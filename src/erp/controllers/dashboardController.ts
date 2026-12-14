import { Request, Response } from 'express';
import User from '../../model/erpModels/user';
import Session from '../../model/erpModels/session';
import StudentSession from '../../model/erpModels/studentSession';
import FeeStructure from '../../model/erpModels/feeStructure';
import Payment from '../../model/erpModels/payment';
import AdmissionApplication from '../../model/erpModels/admissionApplication';

export const getDashboardStats = async (req: Request, res: Response): Promise<void> => {
    try {
        const sessionYear = req.query.session as string;

        let targetSession = null;
        if (sessionYear) {
            targetSession = await Session.findOne({ year: sessionYear });
        }
        if (!targetSession) {
            targetSession = await Session.findOne({ isActive: true }) || await Session.findOne().sort({ createdAt: -1 });
        }

        const sessionId = targetSession ? targetSession._id : null;
        const activeSessionYear = targetSession ? targetSession.year : (sessionYear || '2026-27');

        // 1. Total Students in this session
        const totalStudents = sessionId ? await StudentSession.countDocuments({ sessionId }) : 0;

        // 2. Teaching Staff / Staff Members count
        const teachingStaff = await User.countDocuments({ role: 'user' });

        // 3. Fees Collection & Pending Fees calculation for this session
        let pendingFeeStudentsCount = 0;
        let totalCollection = 0;
        let totalDuesAmount = 0;

        if (sessionId) {
            const studentSessions = await StudentSession.find({ sessionId }).select('_id');
            const studentSessionIds = studentSessions.map(s => s._id);

            if (studentSessionIds.length > 0) {
                // Find all fee structures for students in this session
                const feeStructures = await FeeStructure.find({
                    studentSessionId: { $in: studentSessionIds }
                }).select('_id total status studentSessionId');

                const feeIds = feeStructures.map(f => f._id);

                // Find all payments linked to these fee structures
                const payments = await Payment.find({
                    feeStructureId: { $in: feeIds }
                }).select('feeStructureId amountPaid');

                // Compute total collection
                totalCollection = payments.reduce((sum, p) => sum + (p.amountPaid || 0), 0);

                // Map payments by feeStructureId
                const paymentMap = new Map<string, number>();
                payments.forEach(p => {
                    const fid = p.feeStructureId.toString();
                    paymentMap.set(fid, (paymentMap.get(fid) || 0) + (p.amountPaid || 0));
                });

                // Calculate distinct students who have pending balance
                const studentsWithDues = new Set<string>();
                feeStructures.forEach(f => {
                    const paid = paymentMap.get(f._id.toString()) || 0;
                    const due = (f.total || 0) - paid;
                    if (due > 0) {
                        studentsWithDues.add(f.studentSessionId.toString());
                        totalDuesAmount += due;
                    }
                });

                pendingFeeStudentsCount = studentsWithDues.size;
            }
        }

        // 4. Pending Admissions count
        const pendingAdmissions = await AdmissionApplication.countDocuments({ status: 'PENDING' });

        res.status(200).json({
            success: true,
            stats: {
                totalStudents,
                teachingStaff,
                pendingFeeStudentsCount,
                totalCollection,
                totalDuesAmount,
                pendingAdmissions,
                activeSession: activeSessionYear
            }
        });
    } catch (error: any) {
        console.error('Get dashboard stats error:', error);
        res.status(500).json({ 
            success: false, 
            message: 'Failed to get dashboard stats', 
            error: error.message 
        });
    }
};
