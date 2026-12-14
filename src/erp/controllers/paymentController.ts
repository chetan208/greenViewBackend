import { Request, Response } from 'express';
import mongoose from 'mongoose';
import FeeStructure from '../../model/erpModels/feeStructure';
import Payment from '../../model/erpModels/payment';
import StudentSession from '../../model/erpModels/studentSession';

const generateReceiptNo = async (session: mongoose.ClientSession): Promise<string> => {
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const lastPayment = await Payment.findOne({ receiptNo: new RegExp(`^REC-${dateStr}-`) }).sort({ receiptNo: -1 }).session(session);
    
    let nextNum = 1;
    if (lastPayment) {
        const parts = lastPayment.receiptNo.split('-');
        nextNum = parseInt(parts[2], 10) + 1;
    }
    
    return `REC-${dateStr}-${nextNum.toString().padStart(4, '0')}`;
};

export const makePayment = async (req: Request, res: Response): Promise<void> => {
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
        const { studentSessionId, studentId, amountPaid, paymentMode, feeStructureId } = req.body;
        const targetId = studentSessionId || studentId || req.body.id;

        const numericAmount = parseFloat(amountPaid);
        if (isNaN(numericAmount) || numericAmount <= 0) {
            await session.abortTransaction();
            session.endSession();
            res.status(400).json({ success: false, message: 'Invalid payment amount' });
            return;
        }

        let studentSessionDoc = null;
        if (targetId) {
            studentSessionDoc = await StudentSession.findById(targetId).session(session);
            if (!studentSessionDoc) {
                studentSessionDoc = await StudentSession.findOne({ userId: targetId }).sort({ createdAt: -1 }).session(session);
            }
        }

        let pendingFees: any[] = [];
        
        // 1. If specific fee structure is targeted, pay that one
        if (feeStructureId) {
            const fee = await FeeStructure.findById(feeStructureId).session(session);
            if (!fee) {
                await session.abortTransaction();
                session.endSession();
                res.status(400).json({ success: false, message: 'Fee structure not found' });
                return;
            }
            pendingFees.push(fee);
            if (!studentSessionDoc) {
                studentSessionDoc = await StudentSession.findById(fee.studentSessionId).session(session);
            }
        } else if (studentSessionDoc) {
            // 2. Otherwise, get all pending and partially paid fees for the student session (FIFO)
            pendingFees = await FeeStructure.find({
                studentSessionId: studentSessionDoc._id,
                status: { $in: ['PENDING', 'PARTIALLY_PAID'] }
            }).sort({ createdAt: 1 }).session(session);

            // Fallback: if no pending fees, fetch the latest fee structure
            if (pendingFees.length === 0) {
                const latestFee = await FeeStructure.findOne({
                    studentSessionId: studentSessionDoc._id
                }).sort({ createdAt: -1 }).session(session);
                if (latestFee) {
                    pendingFees.push(latestFee);
                }
            }
        }

        if (pendingFees.length === 0) {
            await session.abortTransaction();
            session.endSession();
            res.status(400).json({ success: false, message: 'No fee structures found for this student to apply payment' });
            return;
        }

        let remainingAmount = numericAmount;
        const paymentsMade = [];

        for (const fee of pendingFees) {
            if (remainingAmount <= 0) break;

            // Calculate how much is already paid for this fee structure
            const existingPayments = await Payment.find({ feeStructureId: fee._id }).session(session);
            const totalPaidSoFar = existingPayments.reduce((sum, p) => sum + p.amountPaid, 0);
            
            const actualDue = fee.total - totalPaidSoFar;
            // If fee has no due but it's the only one targeted, allocate remaining
            const amountToAllocate = actualDue > 0 ? Math.min(remainingAmount, actualDue) : remainingAmount;
            if (amountToAllocate <= 0) continue;

            // Create payment record
            const receiptNo = await generateReceiptNo(session);
            const payment = new Payment({
                feeStructureId: fee._id,
                amountPaid: amountToAllocate,
                paymentMode: paymentMode || 'CASH',
                receiptNo
            });
            await payment.save({ session });
            paymentsMade.push(payment);

            // Update FeeStructure status
            const newTotalPaid = totalPaidSoFar + amountToAllocate;
            if (newTotalPaid >= fee.total && fee.total > 0) {
                fee.status = 'PAID';
            } else if (newTotalPaid > 0) {
                fee.status = 'PARTIALLY_PAID';
            } else {
                fee.status = 'PENDING';
            }
            await fee.save({ session });

            remainingAmount -= amountToAllocate;
        }

        await session.commitTransaction();
        session.endSession();



        res.status(200).json({ 
            success: true, 
            message: `Payment of ₹${numericAmount} collected successfully`, 
            payments: paymentsMade 
        });
    } catch (error: any) {
        await session.abortTransaction();
        session.endSession();
        console.error('Make payment error:', error);
        res.status(500).json({ success: false, message: 'Failed to process payment', error: error.message });
    }
};

export const getReceipt = async (req: Request, res: Response): Promise<void> => {
    try {
        const { feeStructureId } = req.params;
        const payments = await Payment.find({ feeStructureId }).sort({ createdAt: -1 });
        const fee = await FeeStructure.findById(feeStructureId).populate({
            path: 'studentSessionId',
            populate: [
                { path: 'userId' },
                { path: 'classId' }
            ]
        });

        if (!fee) {
            res.status(404).json({ success: false, message: 'Fee structure not found' });
            return;
        }

        res.status(200).json({ success: true, fee, payments });
    } catch (error) {
        console.error('Get receipt error:', error);
        res.status(500).json({ success: false, message: 'Failed to get receipt' });
    }
};
