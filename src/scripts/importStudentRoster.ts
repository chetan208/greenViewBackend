import 'dotenv/config';
import mongoose from 'mongoose';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import User from '../model/erpModels/user';
import Class from '../model/erpModels/class';
import Session from '../model/erpModels/session';
import StudentSession from '../model/erpModels/studentSession';
import AdmissionCounter from '../model/erpModels/admissionCounter';
import { getClassSetKey } from '../erp/services/admissionNumberService';

interface Row {
    grade: number | 'LKG' | 'UKG'; row: number; name: string; phone?: string; admissionNo?: number;
    fatherName?: string; motherName?: string; dob?: string; sex?: string;
    aadhaarNumber?: string; section?: string; station?: string; address?: string; socialCategory?: string; dateOfAdmission?: string;
}

async function run() {
    const rows: Row[] = JSON.parse(readFileSync(process.argv[2], 'utf8'));
    if (!rows.length || rows.some(r => ![1,3,4,5,6,7,8,9,10,11,'LKG','UKG'].includes(r.grade) || !r.name.trim())) {
        throw new Error('Invalid source roster');
    }
    const apply = process.argv[3] === '--apply';
    await mongoose.connect(process.env.MONGODB_URI!, { autoIndex: false, autoCreate: false });
    const term = await Session.findOne({ year: '2026-27', isActive: true }).orFail();
    const classes = await Class.find().lean();
    const original = await StudentSession.find({ sessionId: term._id }).sort('_id').lean();
    const ids = original.map(e => e._id);
    const userIds = original.map(e => e.userId);
    async function fingerprint() {
        const records = await StudentSession.find({ _id: { $in: ids } }).sort('_id').lean();
        const users = await User.find({ _id: { $in: userIds } }).sort('_id').lean();
        return createHash('sha256').update(JSON.stringify([records, users])).digest('hex');
    }
    const before = await fingerprint();
    const existingUsers = await User.find({ role: 'student' }).lean();
    const norm = (s?: string) => (s || '').toLowerCase().replace(/^(mr|mrs|ms)\.?\s+/,'').replace(/\s+/g,' ').trim();
    const pending = rows.filter(r => !existingUsers.some(u =>
        (r.aadhaarNumber && u.studentProfile?.aadhaarNumber === r.aadhaarNumber) ||
        (norm(u.name) === norm(r.name) && (
            (r.fatherName && norm(u.studentProfile?.fatherName) === norm(r.fatherName)) ||
            (r.motherName && norm(u.studentProfile?.motherName) === norm(r.motherName)) ||
            (r.dob && u.studentProfile?.dob?.toISOString() === r.dob) ||
            (r.phone && u.phone === r.phone)
        ))
    ));
    console.log('Existing enrollments', ids.length, 'source', rows.length, 'pending', pending.length);
    if (!apply) return;
    // Install the staff constraint before replacing the old all-users constraint.
    await User.collection.createIndex({ phone: 1, role: 1 }, {
        unique: true, partialFilterExpression: { role: 'user' }
    });
    const old = (await User.collection.indexes()).find(i => i.name === 'phone_1' &&
        i.unique && Object.keys(i.key).length === 1 && i.key.phone === 1);
    if (old) await User.collection.dropIndex(old.name!);
    if (!pending.length) return;
    const imported = await mongoose.connection.transaction(async session => {
        const enrollments = await StudentSession.find({ sessionId: term._id }).session(session).lean();
        if (enrollments.length !== original.length) throw new Error('Roster changed during import');
        const usedCards = new Set(enrollments.map(e => e.cardNo));
        const users = pending.map(r => new User({
            role: 'student', name: r.name, phone: r.phone, studentProfile: {
                fatherName: r.fatherName, motherName: r.motherName, dob: r.dob,
                sex: r.sex, aadhaarNumber: r.aadhaarNumber, address: r.address, socialCategory: r.socialCategory
            }
        }));
        const maxAdmission = new Map<string, number>();
        const entries = pending.map((r,i) => {
            const target = classes.find(c => c.className === (typeof r.grade === 'number' ? 'Class ' + r.grade : r.grade));
            if (!target) throw new Error('Missing class ' + r.grade);
            const key = getClassSetKey(target.className);
            if (r.admissionNo) maxAdmission.set(key, Math.max(maxAdmission.get(key) || 0, r.admissionNo));
            const prefix = target.className.slice(0,3).toUpperCase() + '-';
            const next = 1 + Math.max(0, ...Array.from(usedCards, id => id.startsWith(prefix) ? Number(id.slice(prefix.length)) || 0 : 0));
            const cardNo = prefix + String(next).padStart(3, '0');
            usedCards.add(cardNo);
            return new StudentSession({ userId: users[i]._id, sessionId: term._id, dateOfAdmission: r.dateOfAdmission,
                classId: target._id, section: r.section, station: r.station, admissionNo: r.admissionNo,
                cardNo });
        });
        await User.insertMany(users, { session });
        await StudentSession.insertMany(entries, { session });
        for (const [setKey, lastNumber] of maxAdmission)
            await AdmissionCounter.updateOne({ setKey }, { $max: { lastNumber } }, { session, upsert: true });
        return entries.map(e => e._id);
    });
    const saved = await StudentSession.find({ _id: { $in: imported }, sessionId: term._id }).lean();
    const savedUsers = await User.countDocuments({ _id: { $in: saved.map(e => e.userId) }, role: 'student' });
    if (saved.length !== pending.length || savedUsers !== pending.length || before !== await fingerprint())
        throw new Error('Post-import verification failed');
    console.log('Verified newly enrolled:', saved.length, 'existing unchanged:', ids.length);
    for (const c of classes) {
        const count = saved.filter(e => e.classId.equals(c._id)).length;
        if (count) console.log(c.className, count);
    }
}
run().catch(e => { console.error('Roster import failed:', e.code || e.name); process.exitCode = 1; })
    .finally(() => mongoose.disconnect());
