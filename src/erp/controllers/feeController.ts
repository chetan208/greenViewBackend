import { Request, Response } from 'express';
import FeeStructure from '../../model/erpModels/feeStructure';
import { syncSessionFees } from '../services/sessionFeeSync';
import Payment from '../../model/erpModels/payment';
import Session from '../../model/erpModels/session';
import StudentSession from '../../model/erpModels/studentSession';
import User from '../../model/erpModels/user';
import Class from '../../model/erpModels/class';
import { generateFeeStructuresForSession, syncUnpaidStudentFees } from '../services/feeService';

export const getStudentFees = async (req: Request, res: Response): Promise<void> => {
    try {
        const { studentSessionId } = req.params;
        const studentSession = await StudentSession.findById(studentSessionId).populate('classId');

        let fees = await FeeStructure.find({ studentSessionId }).sort({ createdAt: 1 });
        
        if (studentSession && studentSession.classId) {
            const className = (studentSession.classId as any).className;
            
            // 1. Auto-generate fees if none exist
            if (fees.length === 0) {
                await generateFeeStructuresForSession(studentSession, className, undefined, studentSession.previousSessionDues || 0);
            } else {
                // 2. Sync/verify unpaid fee structures with current fee configuration (PAID ones are preserved)
                await syncUnpaidStudentFees(studentSession, className);
            }
            
            fees = await FeeStructure.find({ studentSessionId }).sort({ createdAt: 1 });
        }

        // Also fetch payments for these fees to give a complete picture
        const feeIds = fees.map(f => f._id);
        const payments = await Payment.find({ feeStructureId: { $in: feeIds } });

        const feesWithPayments = fees.map(f => {
            const feeObj: any = f.toObject ? f.toObject() : { ...f };
            feeObj.id = f._id.toString();
            feeObj.payments = payments.filter(p => p.feeStructureId.toString() === f._id.toString());
            return feeObj;
        });

        res.status(200).json({ 
            success: true, 
            fees: feesWithPayments, 
            feeStructures: feesWithPayments,
            student: { feeStructures: feesWithPayments },
            payments 
        });
    } catch (error) {
        console.error('Get student fees error:', error);
        res.status(500).json({ success: false, message: 'Failed to get student fees' });
    }
};

export const updateFeeStructure = async (req: Request, res: Response): Promise<void> => {
    try {
        const feeId = req.params.feeId;
        const updates = req.body;
        
        // Ensure total is recalculated
        const current = await FeeStructure.findById(feeId);
        if (!current) {
            res.status(404).json({ success: false, message: 'Fee structure not found' });
            return;
        }

        Object.assign(current, updates);
        current.isManuallyEdited = true;
        
        current.total = (current.admissionFee || 0) + (current.tuitionFee || 0) + 
                        (current.examFee || 0) + (current.schoolBusCharges || 0) + 
                        (current.computerFee || 0) + (current.smartClassFee || 0) + 
                        (current.sportsFee || 0) + (current.ptmFine || 0) + 
                        (current.lateFee || 0) + (current.annualCharges || 0) + 
                        (current.otherCharges || 0) + (current.previousSessionDues || 0);

        // Check if total is fully paid now after reduction
        const payments = await Payment.find({ feeStructureId: current._id });
        const totalPaid = payments.reduce((sum, p) => sum + p.amountPaid, 0);
        
        if (totalPaid >= current.total && current.total > 0) {
            current.status = 'PAID';
        } else if (totalPaid > 0) {
            current.status = 'PARTIALLY_PAID';
        } else {
            current.status = 'PENDING';
        }

        await current.save();

        const updatedFeeObj: any = current.toObject ? current.toObject() : { ...current };
        updatedFeeObj.id = current._id.toString();
        updatedFeeObj.payments = payments;

        res.status(200).json({ success: true, message: 'Fee structure updated', fee: updatedFeeObj, feeStructure: updatedFeeObj });
    } catch (error) {
        console.error('Update fee structure error:', error);
        res.status(500).json({ success: false, message: 'Failed to update fee structure' });
    }
};

export const getFeeStats = async (req: Request, res: Response): Promise<void> => {
    try {
        const { session } = req.query;
        if (!session) {
             res.status(400).json({ success: false, message: 'Session is required' });
             return;
        }

        // Find session ID
        const sessionRecord = await Session.findOne({ year: session as string });
        if (!sessionRecord) {
             res.status(404).json({ success: false, message: 'Session not found' });
             return;
        }

        // Total students in session
        const totalStudents = await StudentSession.countDocuments({ sessionId: sessionRecord._id });

        // Get all pending/partially paid fees for this session
        const pendingFees = await FeeStructure.find({
            status: { $in: ['PENDING', 'PARTIALLY_PAID'] }
        }).populate({
            path: 'studentSessionId',
            match: { sessionId: sessionRecord._id }, // Only match this session
            populate: [
                { path: 'userId', select: 'name' },
                { path: 'classId', select: 'className' }
            ]
        });

        // Filter out those where studentSessionId is null (due to match condition)
        const validPendingFees = pendingFees.filter((f: any) => f.studentSessionId != null);

        // Fetch all payments for these valid fees
        const feeIds = validPendingFees.map((f: any) => f._id);
        const payments = await Payment.find({ feeStructureId: { $in: feeIds } });

        const paymentMap = new Map();
        payments.forEach((p: any) => {
            const current = paymentMap.get(p.feeStructureId.toString()) || 0;
            paymentMap.set(p.feeStructureId.toString(), current + p.amountPaid);
        });

        const currentMonth = new Date().toLocaleString('en-US', { month: 'long' });

        const currentPendingMap = new Map<string, any>();
        const prevPendingMap = new Map<string, any>();

        validPendingFees.forEach((f: any) => {
            const paid = paymentMap.get(f._id.toString()) || 0;
            const pendingAmount = f.total - paid;

            if (pendingAmount > 0 && f.studentSessionId) {
                const studentSession = f.studentSessionId as any;
                const studentId = studentSession._id.toString();
                const isCurrentMonth = (f.month === currentMonth || f.month?.startsWith(currentMonth));
                const targetMap = isCurrentMonth ? currentPendingMap : prevPendingMap;

                if (targetMap.has(studentId)) {
                    const existing = targetMap.get(studentId);
                    existing.pendingAmount = Math.round((existing.pendingAmount + pendingAmount) * 100) / 100;
                } else {
                    targetMap.set(studentId, {
                        id: studentSession._id.toString(),
                        userId: studentSession.userId?._id?.toString() || studentSession.userId?.toString(),
                        name: studentSession.userId?.name || 'Student',
                        cardNo: studentSession.cardNo,
                        studentClass: studentSession.classId?.className || f.studentClass,
                        pendingAmount: Math.round(pendingAmount * 100) / 100
                    });
                }
            }
        });

        const currentPendingList = Array.from(currentPendingMap.values());
        const prevPendingList = Array.from(prevPendingMap.values());

        // Get total collection for all fee structures belonging to this session
        const allSessionStudentSessions = await StudentSession.find({ sessionId: sessionRecord._id }).select('_id');
        const allSessionStudentSessionIds = allSessionStudentSessions.map(s => s._id);
        const allSessionFeeStructures = await FeeStructure.find({ studentSessionId: { $in: allSessionStudentSessionIds } }).select('_id');
        const allSessionFeeIds = allSessionFeeStructures.map(f => f._id);
        const allPayments = await Payment.find({ feeStructureId: { $in: allSessionFeeIds } }).select('amountPaid');
        const totalCollected = allPayments.reduce((sum, p) => sum + (p.amountPaid || 0), 0);

        const allPendingStudentIds = new Set([...currentPendingMap.keys(), ...prevPendingMap.keys()]);

        res.status(200).json({ 
            success: true, 
            totalStudents,
            totalCollected,
            pendingCount: allPendingStudentIds.size,
            currentPendingCount: currentPendingList.length,
            prevPendingCount: prevPendingList.length,
            currentPendingList,
            prevPendingList
        });
    } catch (error) {
        console.error('Error fetching stats:', error);
        res.status(500).json({ success: false, message: 'Failed to get stats' });
    }
};

export const syncIncomeAnalysis = async (req: Request, res: Response): Promise<void> => {
    const year = req.body?.session;
    if (typeof year !== 'string' || !/^\d{4}-(?:\d{2}|\d{4})$/.test(year)) {
        res.status(400).json({ success: false, message: 'Select an academic session.' });
        return;
    }
    try {
        const term = await Session.findOne({ year });
        if (!term) {
            res.status(404).json({ success: false, message: 'Session not found.' });
            return;
        }
        const result = await syncSessionFees(term);
        res.json({ success: true, ...result });
    } catch (error) {
        console.error('Fee sync failed', error instanceof Error ? error.name : 'Unknown error');
        res.status(500).json({ success: false, message: 'Fee sync failed. Please retry.' });
    }
};

export const getIncomeAnalysis = async (req: Request, res: Response): Promise<void> => {
    try {
        const { session } = req.query;
        let targetSession: any = null;
        if (session !== undefined && typeof session !== 'string') {
            res.status(400).json({ success: false, message: 'Invalid session' });
            return;
        }
        if (session) {
            targetSession = await Session.findOne({ 
                $or: [
                    { year: session },
                    { year: (session as string).replace(/(\d{4})-(\d{4})/, (m, y1, y2) => `${y1}-${y2.substring(2)}`) },
                    { year: (session as string).replace(/(\d{4})-(\d{2})/, (m, y1, y2) => `${y1}-20${y2}`) }
                ]
            });
        } else {
            targetSession = (await Session.findOne({ isActive: true })) || (await Session.findOne().sort({ year: -1 }));
        }

        if (!targetSession) {
            res.status(404).json({ success: false, message: "Session not found" });
            return;
        }

        // 1. Fetch all student sessions for this academic session
        const studentSessions = await StudentSession.find({ sessionId: targetSession._id })
            .populate({ path: 'userId', select: 'name phone studentProfile' })
            .populate({ path: 'classId', select: 'className' });

        if (!studentSessions || studentSessions.length === 0) {
            res.status(200).json({ success: true, data: [] });
            return;
        }

        const studentSessionIds = studentSessions.map(s => s._id);

        // 2. Fetch all fee structures for these student sessions
        const feeStructures = await FeeStructure.find({ studentSessionId: { $in: studentSessionIds } });
        const feeStructureIds = feeStructures.map(f => f._id);

        // 3. Fetch all payments for these fee structures
        const payments = await Payment.find({ feeStructureId: { $in: feeStructureIds } });

        // Map total payments by feeStructureId
        const paymentsByFeeId = new Map<string, number>();
        payments.forEach(p => {
            const fId = p.feeStructureId.toString();
            paymentsByFeeId.set(fId, (paymentsByFeeId.get(fId) || 0) + (p.amountPaid || 0));
        });

        // Group fee structures by studentSessionId
        const feesByStudentSession = new Map<string, any[]>();
        feeStructures.forEach(f => {
            const sId = f.studentSessionId.toString();
            if (!feesByStudentSession.has(sId)) {
                feesByStudentSession.set(sId, []);
            }
            feesByStudentSession.get(sId)!.push(f);
        });

        // Academic month order
        const monthOrder = ["April", "May", "June", "July", "August", "September", "October", "November", "December", "January", "February", "March"];
        const classOrder = ["Nursery", "LKG", "UKG", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th", "10th", "11th", "12th"];

        const getMonthName = (monthStr: string) => monthStr.split('-')[0].trim();
        const getMonthIndex = (monthStr: string) => {
            const name = getMonthName(monthStr);
            const idx = monthOrder.indexOf(name);
            return idx >= 0 ? idx : 999;
        };

        const monthsMap: Record<string, any> = {};

        studentSessions.forEach(stSession => {
            const sId = stSession._id.toString();
            const user = stSession.userId as any;
            const classObj = stSession.classId as any;
            const className = classObj?.className || 'Unknown';
            const studentName = user?.name || 'Student';
            const cardNo = stSession.cardNo || '';
            const contactNo = user?.phone || user?.studentProfile?.fatherMobile || user?.studentProfile?.motherMobile || '';
            const studentFees = feesByStudentSession.get(sId) || [];

            studentFees.forEach(fee => {
                const monthKey = getMonthName(fee.month);

                if (!monthsMap[monthKey]) {
                    monthsMap[monthKey] = {
                        month: monthKey,
                        totalDemand: 0,
                        totalPaid: 0,
                        totalPending: 0,
                        classes: {} as Record<string, any>,
                        unpaidStudents: [] as any[]
                    };
                }

                const mData = monthsMap[monthKey];
                const demand = fee.total || 0;
                const paid = paymentsByFeeId.get(fee._id.toString()) || 0;
                const pending = Math.max(0, Math.round((demand - paid) * 100) / 100);

                mData.totalDemand = Math.round((mData.totalDemand + demand) * 100) / 100;
                mData.totalPaid = Math.round((mData.totalPaid + paid) * 100) / 100;
                mData.totalPending = Math.round((mData.totalPending + pending) * 100) / 100;

                if (fee.status !== "PAID" && pending > 0) {
                    mData.unpaidStudents.push({
                        id: stSession._id.toString(),
                        userId: user?._id?.toString(),
                        name: studentName,
                        cardNo,
                        className,
                        contactNo,
                        demand,
                        paid,
                        pending,
                        status: fee.status
                    });
                }

                if (!mData.classes[className]) {
                    mData.classes[className] = {
                        className,
                        demand: 0,
                        paid: 0,
                        pending: 0,
                        studentCount: 0,
                        paidCount: 0,
                        partialCount: 0,
                        pendingCount: 0
                    };
                }

                const cData = mData.classes[className];
                cData.demand = Math.round((cData.demand + demand) * 100) / 100;
                cData.paid = Math.round((cData.paid + paid) * 100) / 100;
                cData.pending = Math.round((cData.pending + pending) * 100) / 100;
                cData.studentCount += 1;

                if (fee.status === "PAID" || pending <= 0) {
                    cData.paidCount += 1;
                } else if (fee.status === "PARTIALLY_PAID" || paid > 0) {
                    cData.partialCount += 1;
                } else {
                    cData.pendingCount += 1;
                }
            });
        });

        const formattedData = Object.values(monthsMap).map(mData => {
            const classesArr = Object.values(mData.classes).sort((a: any, b: any) => {
                const idxA = classOrder.indexOf(a.className);
                const idxB = classOrder.indexOf(b.className);
                if (idxA !== -1 && idxB !== -1) return idxA - idxB;
                if (idxA !== -1) return -1;
                if (idxB !== -1) return 1;
                return a.className.localeCompare(b.className);
            });

            const sortedUnpaid = [...mData.unpaidStudents].sort((a, b) => {
                const aNum = parseInt(a.cardNo);
                const bNum = parseInt(b.cardNo);
                if (!isNaN(aNum) && !isNaN(bNum)) {
                    return aNum - bNum;
                }
                return (a.cardNo || "").localeCompare(b.cardNo || "");
            });

            return {
                ...mData,
                classes: classesArr,
                unpaidStudents: sortedUnpaid
            };
        });

        // Sort months in academic calendar order (April to March)
        formattedData.sort((a, b) => {
            return getMonthIndex(a.month) - getMonthIndex(b.month);
        });

        // Calculate cumulative demand: current month fee + all previous months' pending
        let carryForwardPending = 0;
        const classCarryForward: Record<string, number> = {};

        for (const mData of formattedData) {
            mData.monthDemand = mData.totalDemand;
            mData.cumulativeDemand = Math.round((mData.totalDemand + carryForwardPending) * 100) / 100;

            for (const cls of mData.classes) {
                const prevPending = classCarryForward[cls.className] || 0;
                cls.monthDemand = cls.demand;
                cls.cumulativeDemand = Math.round((cls.demand + prevPending) * 100) / 100;
                classCarryForward[cls.className] = Math.round((prevPending + cls.pending) * 100) / 100;
            }

            carryForwardPending = Math.round((carryForwardPending + mData.totalPending) * 100) / 100;
        }

        res.status(200).json({
            success: true,
            data: formattedData
        });
    } catch (error: any) {
        console.error("Error in getIncomeAnalysis:", error);
        res.status(500).json({ success: false, message: error.message || "Internal server error" });
    }
};

export const listFeeStructures = async (req: Request, res: Response): Promise<void> => {
    try {
        const { class: className, month, status, limit = 100 } = req.query;
        
        const filter: any = {};
        if (className) filter.studentClass = className;
        if (month) filter.month = month;
        if (status) filter.status = status;

        const fees = await FeeStructure.find(filter)
            .populate({
                path: 'studentSessionId',
                populate: { path: 'userId', select: 'name phone' }
            })
            .limit(Number(limit))
            .sort({ createdAt: -1 });

        res.status(200).json({ success: true, fees });
    } catch (error) {
        console.error('List fee structures error:', error);
        res.status(500).json({ success: false, message: 'Failed to list fee structures' });
    }
};
