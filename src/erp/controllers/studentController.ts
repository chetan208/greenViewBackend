import { Request, Response } from 'express';
import mongoose from 'mongoose';
import User from '../../model/erpModels/user';
import Session from '../../model/erpModels/session';
import Class from '../../model/erpModels/class';
import StudentSession from '../../model/erpModels/studentSession';
import FeeStructure from '../../model/erpModels/feeStructure';
import Payment from '../../model/erpModels/payment';
import AdmissionCounter from '../../model/erpModels/admissionCounter';
import { generateFeeStructuresForSession, syncPendingFeesAfterDiscountUpdate } from '../services/feeService';
import { getClassSetKey, getNextAdmissionNumber, peekNextAdmissionNumber } from '../services/admissionNumberService';


export const createStudent = async (req: Request, res: Response): Promise<void> => {
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
        const data = req.body;
        
        let targetSessionYear = data.sessionYear;
        let activeSession;

        if (targetSessionYear) {
            activeSession = await Session.findOne({ year: targetSessionYear }).session(session);
            if (!activeSession) {
                activeSession = new Session({
                    year: targetSessionYear,
                    isActive: true,
                    admissionsOpen: false
                });
                await activeSession.save({ session });
                // Make it the only active session
                await Session.updateMany({ _id: { $ne: activeSession._id } }, { isActive: false }).session(session);
            }
        } else {
            activeSession = await Session.findOne({ isActive: true }).session(session);
        }

        if (!activeSession) {
            await session.abortTransaction();
            session.endSession();
            res.status(400).json({ success: false, message: 'No session found and none provided' });
            return;
        }

        let classDoc;
        if (data.classId) {
            classDoc = await Class.findById(data.classId).session(session);
        } else if (data.className) {
            classDoc = await Class.findOne({ className: data.className }).session(session);
        }

        if (!classDoc) {
            await session.abortTransaction();
            session.endSession();
            res.status(400).json({ success: false, message: 'Class not found' });
            return;
        }

        // 1. Create or Find User
        const phone = data.contactNo || data.fatherMobile;
        let user = data.aadhaarNumber
            ? await User.findOne({ role: 'student', 'studentProfile.aadhaarNumber': data.aadhaarNumber }).session(session)
            : null;
        
        let photoUrl = data.photoUrl;
        let photoPublicId = data.photoPublicId;
        
        if (req.file) {
            photoUrl = req.file.path;
            photoPublicId = req.file.filename;
        }

        if (!user) {
            user = new User({
                phone: phone,
                role: 'student',
                name: data.name || data.studentName,
                photoUrl: photoUrl,
                photoPublicId: photoPublicId,
                cloudName: data.cloudName,
                studentProfile: {
                    fatherName: data.fatherName,
                    fatherMobile: data.fatherMobile,
                    motherName: data.motherName,
                    motherMobile: data.motherMobile,
                    guardianName: data.guardianName,
                    guardianMobile: data.guardianMobile,
                    dob: data.dob,
                    sex: data.sex,
                    religion: data.religion,
                    socialCategory: data.socialCategory,
                    motherTongue: data.motherTongue,
                    aadhaarNumber: data.aadhaarNumber,
                    address: data.address,
                    village: data.village,
                    postOffice: data.postOffice,
                    tehsil: data.tehsil,
                    district: data.district,
                    state: data.state,
                    pinCode: data.pinCode,
                    prevSchoolName: data.prevSchoolName,
                    prevSchoolMedium: data.prevSchoolMedium,
                    stream: data.stream,
                    subjects: data.subjects,
                    previousExams: data.previousExams,
                    bankAccountNo: data.bankAccountNo,
                    bankName: data.bankName,
                    bankBranch: data.bankBranch,
                    ifscCode: data.ifscCode,
                    bplStatus: data.bplStatus,
                    fatherOccupation: data.fatherOccupation,
                    annualIncome: data.annualIncome,
                    panNumber: data.panNumber
                }
            });
            await user.save({ session });
        }

        // 2. Assign Admission Number based on Class Set
        const setKey = getClassSetKey(classDoc.className);
        let assignedAdmissionNo: number;
        if (data.admissionNo !== undefined && data.admissionNo !== null && data.admissionNo !== '' && !isNaN(Number(data.admissionNo))) {
            assignedAdmissionNo = Number(data.admissionNo);
            // Sync counter if manual number is higher
            await AdmissionCounter.findOneAndUpdate(
                { setKey },
                { $max: { lastNumber: assignedAdmissionNo } },
                { upsert: true, session }
            );
        } else {
            assignedAdmissionNo = await getNextAdmissionNumber(setKey, session);
        }

        // 3. Create StudentSession
        const classPrefix = classDoc.className.substring(0, 3).toUpperCase();
        const lastStudentSession = await StudentSession.findOne({ 
            sessionId: activeSession._id,
            cardNo: new RegExp(`^${classPrefix}-`)
        }).sort({ cardNo: -1 }).session(session);

        let nextCardNum = 1;
        if (lastStudentSession) {
            const parts = lastStudentSession.cardNo.split('-');
            if (parts.length > 1) {
                nextCardNum = parseInt(parts[1], 10) + 1;
            }
        }
        const cardNo = `${classPrefix}-${nextCardNum.toString().padStart(3, '0')}`;

        const studentSession = new StudentSession({
            userId: user._id,
            sessionId: activeSession._id,
            classId: classDoc._id,
            section: data.section,
            cardNo,
            admissionNo: assignedAdmissionNo,
            dateOfAdmission: data.admissionDate ? new Date(data.admissionDate) : (data.dateOfAdmission ? new Date(data.dateOfAdmission) : new Date()),
            station: data.station,
            discountTuition: data.discountTuition || 0,
            discountBus: data.discountBus || 0,
            discountAdmission: data.discountAdmission || 0,
            discountAnnual: data.discountAnnual || 0,
            discountExam: data.discountExam || 0,
            discountComputer: data.discountComputer || 0,
            previousSessionDues: data.previousSessionDues || 0
        });
        await studentSession.save({ session });

        // 3. Generate FeeStructures starting from admission month
        const startMonthIndex = (data.admissionMonthIndex !== undefined && data.admissionMonthIndex !== null)
            ? Number(data.admissionMonthIndex)
            : undefined;
        await generateFeeStructuresForSession(studentSession, classDoc.className, startMonthIndex, data.previousSessionDues || 0);

        await session.commitTransaction();
        session.endSession();



        res.status(201).json({ success: true, message: 'Student created successfully', user, studentSession });
    } catch (error: any) {
        await session.abortTransaction();
        session.endSession();
        console.error('Create student error:', error);
        res.status(500).json({ success: false, message: 'Failed to create student', error: error.message });
    }
};

export const getStudents = async (req: Request, res: Response): Promise<void> => {
    try {
        const searchStr = req.query.search ? String(req.query.search).trim() : '';
        const classIdStr = req.query.classId ? String(req.query.classId) : '';
        const sessionStr = req.query.session ? String(req.query.session) : '';
        const page = Math.max(1, parseInt(String(req.query.page || 1)) || 1);
        const rawLimit = req.query.limit !== undefined ? parseInt(String(req.query.limit)) : 20;
        const limit = isNaN(rawLimit) ? 20 : rawLimit;

        let activeSessionId: string | null = sessionStr || null;

        if (sessionStr && !mongoose.Types.ObjectId.isValid(sessionStr)) {
            const sessionDoc = await Session.findOne({ year: sessionStr });
            if (sessionDoc) activeSessionId = (sessionDoc._id as any).toString();
            else activeSessionId = null;
        }

        if (!activeSessionId) {
            const activeSession = await Session.findOne({ isActive: true });
            activeSessionId = activeSession ? (activeSession._id as any).toString() : null;
        }

        const filter: any = { sessionId: activeSessionId };
        if (classIdStr) filter.classId = classIdStr;
        // Include sections from imported rosters, even when the class setup is incomplete.
        const sections = req.query.includeSections === 'true'
            ? await StudentSession.distinct('section', filter)
            : undefined;
        const section = typeof req.query.section === 'string' ? req.query.section.trim() : '';
        if (section) {
            const escaped = section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            filter.section = new RegExp(`^\\s*${escaped}\\s*$`, 'i');
        }

        // Search strictly on Student Name OR Admission Number
        if (searchStr) {
            const isNumeric = /^\d+$/.test(searchStr);
            const matchingUsers = await User.find({ 
                role: 'student', 
                name: { $regex: searchStr, $options: 'i' } 
            }).select('_id');
            const userIds = matchingUsers.map(u => u._id);

            if (isNumeric) {
                const searchNum = parseInt(searchStr, 10);
                filter.$or = [
                    { admissionNo: searchNum },
                    { userId: { $in: userIds } }
                ];
            } else {
                filter.userId = { $in: userIds };
            }
        }

        const total = await StudentSession.countDocuments(filter);

        let query = StudentSession.find(filter)
            .populate('userId', '-otp -otpExpiry')
            .populate('classId', 'className')
            .sort({ admissionNo: 1, cardNo: 1, createdAt: 1 });

        if (limit > 0) {
            const skip = (page - 1) * limit;
            query = query.skip(skip).limit(limit);
        }

        const studentSessions = await query.exec();
        const validSessions = studentSessions.filter(s => s.userId != null);

        res.status(200).json({ 
            success: true, 
            students: validSessions,
            sections,
            total,
            pagination: { 
                total, 
                page, 
                limit: limit > 0 ? limit : total,
                pages: limit > 0 ? Math.ceil(total / limit) : 1
            }
        });
    } catch (error) {
        console.error('Get students error:', error);
        res.status(500).json({ success: false, message: 'Failed to get students' });
    }
};

export const getStudentById = async (req: Request, res: Response): Promise<void> => {
    try {
        const studentSession = await StudentSession.findById(req.params.id)
            .populate('userId', '-otp -otpExpiry')
            .populate('classId')
            .populate('sessionId');

        if (!studentSession) {
            res.status(404).json({ success: false, message: 'Student session not found' });
            return;
        }

        res.status(200).json({ success: true, studentSession });
    } catch (error) {
        console.error('Get student by id error:', error);
        res.status(500).json({ success: false, message: 'Failed to get student' });
    }
};

export const updateStudent = async (req: Request, res: Response): Promise<void> => {
    const session = await mongoose.startSession();
    session.startTransaction();
    
    try {
        const studentSession = await StudentSession.findById(req.params.id)
            .populate('classId')
            .session(session);

        if (!studentSession) {
            await session.abortTransaction();
            session.endSession();
            res.status(404).json({ success: false, message: 'Student session not found' });
            return;
        }

        const user = await User.findById(studentSession.userId).session(session);
        if (!user) {
            await session.abortTransaction();
            session.endSession();
            res.status(404).json({ success: false, message: 'Student user profile not found' });
            return;
        }

        const data = req.body;

        // 1. Update User Profile
        if (data.name !== undefined) user.name = data.name;
        if (data.contactNo !== undefined) {
            const currentBasePhone = (user.phone || '').split('_')[0];
            if (data.contactNo !== currentBasePhone) {
                user.phone = data.contactNo;
            }
        }
        
        if (req.file) {
            user.photoUrl = req.file.path;
            user.photoPublicId = req.file.filename;
        }
        
        const profileFields = [
            'fatherName', 'motherName', 'dob', 'sex', 'religion', 'socialCategory', 
            'motherTongue', 'address', 'prevSchoolName', 'aadhaarNumber',
            'fatherMobile', 'motherMobile', 'guardianName', 'guardianMobile',
            'village', 'postOffice', 'tehsil', 'district', 'state', 'pinCode'
        ];

        if (!user.studentProfile) user.studentProfile = {} as any;

        profileFields.forEach(field => {
            if (data[field] !== undefined) {
                (user.studentProfile as any)[field] = data[field];
            }
        });

        await user.save({ session });

        // 2. Update StudentSession
        let discountsChanged = false;
        const sessionFields = [
            'section', 'cardNo', 'station',
            'discountTuition', 'discountBus', 'discountAdmission',
            'discountAnnual', 'discountExam', 'discountComputer'
        ];

        sessionFields.forEach(field => {
            if (data[field] !== undefined) {
                if (field.startsWith('discount') && (studentSession as any)[field] !== Number(data[field])) {
                    discountsChanged = true;
                }
                if (field.startsWith('discount')) {
                    (studentSession as any)[field] = Number(data[field]) || 0;
                } else {
                    (studentSession as any)[field] = data[field];
                }
            }
        });

        if (data.admissionNo !== undefined) {
            studentSession.admissionNo = data.admissionNo ? Number(data.admissionNo) : undefined;
        }

        // if classId is updated
        if (data.classId && data.classId !== (studentSession.classId as any)._id.toString()) {
            studentSession.classId = new mongoose.Types.ObjectId(data.classId);
            discountsChanged = true; // changing class also recalculates fees
        }
        
        // if station is updated
        if (data.station !== undefined && data.station !== studentSession.station) {
            discountsChanged = true;
        }

        await studentSession.save({ session });

        // 3. Sync Pending Fees if needed
        if (discountsChanged) {
            // Need to populate classId to get the className for calculateMonthlyFee
            await studentSession.populate('classId');
            const className = (studentSession.classId as any).className;
            await syncPendingFeesAfterDiscountUpdate(studentSession, className);
        }

        await session.commitTransaction();
        session.endSession();

        res.status(200).json({ success: true, message: 'Student profile updated successfully' });
    } catch (error) {
        await session.abortTransaction();
        session.endSession();
        console.error('Update student error:', error);
        res.status(500).json({ success: false, message: 'Failed to update student' });
    }
};

export const deleteStudent = async (req: Request, res: Response): Promise<void> => {
    const session = await mongoose.startSession();
    session.startTransaction();
    try {
        const studentSession = await StudentSession.findById(req.params.id).session(session);
        if (!studentSession) {
            await session.abortTransaction();
            session.endSession();
            res.status(404).json({ success: false, message: 'Student session not found' });
            return;
        }

        // Delete associated fee structures and payments
        const feeStructures = await FeeStructure.find({ studentSessionId: studentSession._id }).session(session);
        const feeStructureIds = feeStructures.map(f => f._id);

        await Payment.deleteMany({ feeStructureId: { $in: feeStructureIds } }).session(session);
        await FeeStructure.deleteMany({ studentSessionId: studentSession._id }).session(session);
        await StudentSession.findByIdAndDelete(studentSession._id).session(session);

        // Check if user has any other student sessions
        const remainingSessions = await StudentSession.countDocuments({ userId: studentSession.userId }).session(session);
        if (remainingSessions === 0) {
            await User.findByIdAndDelete(studentSession.userId).session(session);
        }

        await session.commitTransaction();
        session.endSession();
        res.status(200).json({ success: true, message: 'Student deleted successfully' });
    } catch (error: any) {
        await session.abortTransaction();
        session.endSession();
        console.error('Delete student error:', error);
        res.status(500).json({ success: false, message: 'Failed to delete student', error: error.message });
    }
};

export const promoteStudent = async (req: Request, res: Response): Promise<void> => {
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
        const { id } = req.params;
        const { nextClassId, targetSessionYear } = req.body;

        if (!nextClassId) {
            await session.abortTransaction();
            session.endSession();
            res.status(400).json({ success: false, message: 'Next class ID is required' });
            return;
        }

        const currentStudentSession = await StudentSession.findById(id)
            .populate('classId')
            .populate('sessionId')
            .session(session);

        if (!currentStudentSession) {
            await session.abortTransaction();
            session.endSession();
            res.status(404).json({ success: false, message: 'Current student session not found' });
            return;
        }

        const nextClassDoc = await Class.findById(nextClassId).session(session);
        if (!nextClassDoc) {
            await session.abortTransaction();
            session.endSession();
            res.status(404).json({ success: false, message: 'Target class not found' });
            return;
        }

        // Determine target session
        let targetYear = targetSessionYear;
        if (!targetYear) {
            const currentYearStr = (currentStudentSession.sessionId as any)?.year || '';
            const parts = currentYearStr.split('-');
            if (parts.length === 2) {
                const startYear = parseInt(parts[0], 10);
                const nextStart = startYear + 1;
                const nextEnd = (startYear + 2).toString().slice(-2);
                targetYear = `${nextStart}-${nextEnd}`;
            }
        }

        if (!targetYear) {
            await session.abortTransaction();
            session.endSession();
            res.status(400).json({ success: false, message: 'Could not determine target academic session' });
            return;
        }

        let targetSessionDoc = await Session.findOne({ year: targetYear }).session(session);
        if (!targetSessionDoc) {
            targetSessionDoc = new Session({
                year: targetYear,
                isActive: false,
                admissionsOpen: false
            });
            await targetSessionDoc.save({ session });
        }

        // Check if student is already in target session
        const existingTargetSession = await StudentSession.findOne({
            userId: currentStudentSession.userId,
            sessionId: targetSessionDoc._id
        }).session(session);

        if (existingTargetSession) {
            await session.abortTransaction();
            session.endSession();
            res.status(400).json({ success: false, message: `Student is already enrolled in session ${targetYear}` });
            return;
        }

        // Determine Admission Number based on set comparison
        const currentClassName = (currentStudentSession.classId as any)?.className || '';
        const currentSet = getClassSetKey(currentClassName);
        const targetSet = getClassSetKey(nextClassDoc.className);

        let targetAdmissionNo: number;
        if (currentSet === targetSet && currentStudentSession.admissionNo) {
            // Same set: keep existing admission number
            targetAdmissionNo = currentStudentSession.admissionNo;
        } else {
            // Set changed or student did not have an admission number: assign new admission number from target set
            targetAdmissionNo = await getNextAdmissionNumber(targetSet, session);
        }

        // Generate new cardNo for target class and session
        const classPrefix = nextClassDoc.className.substring(0, 3).toUpperCase();
        const lastStudentSession = await StudentSession.findOne({
            sessionId: targetSessionDoc._id,
            cardNo: new RegExp(`^${classPrefix}-`)
        }).sort({ cardNo: -1 }).session(session);

        let nextCardNum = 1;
        if (lastStudentSession) {
            const parts = lastStudentSession.cardNo.split('-');
            if (parts.length > 1) {
                nextCardNum = parseInt(parts[1], 10) + 1;
            }
        }
        const newCardNo = `${classPrefix}-${nextCardNum.toString().padStart(3, '0')}`;

        // Calculate unpaid dues from current session
        const pendingFeeStructures = await FeeStructure.find({
            studentSessionId: currentStudentSession._id,
            status: { $in: ['PENDING', 'PARTIALLY_PAID'] }
        }).session(session);

        let previousDuesTotal = 0;
        for (const fee of pendingFeeStructures) {
            const payments = await Payment.find({ feeStructureId: fee._id }).session(session);
            const paid = payments.reduce((sum, p) => sum + (p.amountPaid || 0), 0);
            previousDuesTotal += Math.max(0, fee.total - paid);
        }

        const newStudentSession = new StudentSession({
            userId: currentStudentSession.userId,
            sessionId: targetSessionDoc._id,
            classId: nextClassDoc._id,
            section: currentStudentSession.section,
            cardNo: newCardNo,
            admissionNo: targetAdmissionNo,
            station: currentStudentSession.station,
            dateOfAdmission: currentStudentSession.dateOfAdmission || new Date(),
            discountTuition: currentStudentSession.discountTuition || 0,
            discountBus: currentStudentSession.discountBus || 0,
            discountAdmission: currentStudentSession.discountAdmission || 0,
            discountAnnual: currentStudentSession.discountAnnual || 0,
            discountExam: currentStudentSession.discountExam || 0,
            discountComputer: currentStudentSession.discountComputer || 0,
            previousSessionDues: previousDuesTotal
        });

        await newStudentSession.save({ session });

        // Generate fee structures for target session starting from April (index 0)
        await generateFeeStructuresForSession(newStudentSession, nextClassDoc.className, 0, previousDuesTotal);

        await session.commitTransaction();
        session.endSession();

        res.status(200).json({
            success: true,
            message: `Student promoted successfully to ${nextClassDoc.className} for session ${targetYear}`,
            studentSession: newStudentSession
        });
    } catch (error: any) {
        await session.abortTransaction();
        session.endSession();
        console.error('Promote student error:', error);
        res.status(500).json({ success: false, message: 'Failed to promote student', error: error.message });
    }
};

export const getNextRollNo = async (req: Request, res: Response): Promise<void> => {
    try {
        const { classId } = req.query;
        if (!classId) {
            res.status(400).json({ success: false, message: 'classId is required' });
            return;
        }

        const classDoc = await Class.findById(classId);
        if (!classDoc) {
            res.status(404).json({ success: false, message: 'Class not found' });
            return;
        }

        const activeSession = await Session.findOne({ isActive: true });
        if (!activeSession) {
            res.status(400).json({ success: false, message: 'No active session found' });
            return;
        }

        const classPrefix = classDoc.className.substring(0, 3).toUpperCase();
        const lastStudentSession = await StudentSession.findOne({ 
            sessionId: activeSession._id,
            cardNo: new RegExp(`^${classPrefix}-`)
        }).sort({ cardNo: -1 });

        let nextCardNum = 1;
        if (lastStudentSession) {
            const parts = lastStudentSession.cardNo.split('-');
            if (parts.length > 1) {
                nextCardNum = parseInt(parts[1], 10) + 1;
            }
        }
        
        const cardNo = `${classPrefix}-${nextCardNum.toString().padStart(3, '0')}`;
        const setKey = getClassSetKey(classDoc.className);
        const nextAdmissionNo = await peekNextAdmissionNumber(setKey);

        res.status(200).json({ success: true, cardNo, rollNo: cardNo, nextAdmissionNo, classSet: setKey });
    } catch (error) {
        console.error('Get next roll no error:', error);
        res.status(500).json({ success: false, message: 'Failed to generate roll no' });
    }
};
