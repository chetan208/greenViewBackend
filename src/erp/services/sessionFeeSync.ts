import mongoose from 'mongoose';
import Class from '../../model/erpModels/class';
import ClassMonthlyFee from '../../model/erpModels/classMonthlyFee';
import FeeStructure from '../../model/erpModels/feeStructure';
import Payment from '../../model/erpModels/payment';
import { ISession } from '../../model/erpModels/session';
import StudentSession from '../../model/erpModels/studentSession';
import TransportFee from '../../model/erpModels/transportFee';
import { buildMonthlyFee } from './feeService';

const months = ['April','May','June','July','August','September','October','November','December','January','February','March'];

// Count months relative to April, using the school's timezone even on UTC servers.
function monthIndex(date: Date, year: number) {
    const local = new Date(date.getTime() + 330 * 60000);
    return (local.getUTCFullYear() - year) * 12 + local.getUTCMonth() - 3;
}

export async function syncSessionFees(term: ISession, today = new Date()) {
    const year = Number(term.year.slice(0, 4));
    const end = Math.min(11, monthIndex(today, year));
    return mongoose.connection.transaction(async session => {
        const students = await StudentSession.find({ sessionId: term._id }).session(session);
        const classes = new Map((await Class.find().session(session)).map(c => [String(c._id), c]));
        const overrides = new Map((await ClassMonthlyFee.find().session(session))
            .map(c => [c.className + ':' + c.monthName, c]));
        const routes = new Map((await TransportFee.find().session(session)).map(r => [r.station, r.amount]));
        const fees = await FeeStructure.find({ studentSessionId: { $in: students.map(s => s._id) } })
            .sort({ createdAt: 1, _id: 1 }).session(session);
        const payments = await Payment.find({ feeStructureId: { $in: fees.map(f => f._id) } }).session(session);
        const paid = new Map<string, number>();
        for (const payment of payments) {
            const id = String(payment.feeStructureId);
            paid.set(id, (paid.get(id) || 0) + payment.amountPaid);
        }

        const first = new Map<string, string>();
        const existing = new Map<string, typeof fees[number]>();
        for (const fee of fees) {
            const id = String(fee.studentSessionId);
            if (!first.has(id)) first.set(id, String(fee._id));
            existing.set(id + ':' + fee.month.split('-')[0].trim(), fee);
        }
        const writes = [];
        let eligible = 0;
        for (const student of students) {
            const start = Math.max(0, monthIndex(student.dateOfAdmission || student.createdAt, year));
            if (start > end) continue;
            eligible++;
            const base = classes.get(String(student.classId));
            if (!base) throw new Error('Missing class configuration');
            const id = String(student._id);
            const bus = Math.max(0, (routes.get(student.station || '') || 0) - student.discountBus);
            for (let i = start; i <= end; i++) {
                const month = months[i];
                const old = existing.get(id + ':' + month);
                if (old && (old.status === 'PAID' || old.isManuallyEdited)) continue;
                const key = base.className + ':' + month;
                const config = overrides.get(key + '-' + (year + Number(i >= 9))) || overrides.get(key) || base;
                const initial = first.has(id) ? first.get(id) === String(old?._id) : i === start;
                const dues = old ? old.previousSessionDues : initial ? student.previousSessionDues : 0;
                const data = buildMonthlyFee(student, old?.month || month, base.className, initial, dues || 0, config, bus);
                if (!old) {
                    writes.push({ insertOne: { document: data } });
                    continue;
                }
                const amount = paid.get(String(old._id)) || 0;
                data.status = amount >= data.total && data.total > 0 ? 'PAID' : amount > 0 ? 'PARTIALLY_PAID' : 'PENDING';
                if (Object.entries(data).some(([field, value]) => old.get(field) !== value && field !== 'studentSessionId')) {
                    writes.push({ updateOne: { filter: { _id: old._id }, update: { $set: data } } });
                }
            }
        }
        const result = writes.length ? await FeeStructure.bulkWrite(writes, { session }) : null;
        return { students: eligible, created: result?.insertedCount || 0, updated: result?.modifiedCount || 0 };
    });
}
