import dotenv from 'dotenv';
dotenv.config();

import mongoose from 'mongoose';
import User from '../model/erpModels/user';
import Session from '../model/erpModels/session';
import Class from '../model/erpModels/class';
import StudentSession from '../model/erpModels/studentSession';
import TransportFee from '../model/erpModels/transportFee';
import AdmissionCounter from '../model/erpModels/admissionCounter';
import { generateFeeStructuresForSession } from '../erp/services/feeService';

const class2Students = [
  { rollNo: 1, admissionNo: 652, name: 'Shivansh', prevDues: 0, station: null },
  { rollNo: 2, admissionNo: 654, name: 'Amayra', prevDues: 7400, station: null },
  { rollNo: 3, admissionNo: 653, name: 'Navya', prevDues: 0, station: null },
  { rollNo: 4, admissionNo: 666, name: 'Vihan', prevDues: 1600, station: 'Jia', busFee: 600, discountBus: 0 },
  { rollNo: 5, admissionNo: 671, name: 'Rishav', prevDues: 6889, station: null },
  { rollNo: 6, admissionNo: 659, name: 'Amishi', prevDues: 0, station: null },
  { rollNo: 7, admissionNo: 670, name: 'Jasdeep', prevDues: 0, station: null },
  { rollNo: 8, admissionNo: 656, name: 'Arya', prevDues: 0, station: null },
  { rollNo: 9, admissionNo: 657, name: 'Kareer', prevDues: 800, station: null },
  { rollNo: 10, admissionNo: 680, name: 'Mayra', prevDues: 0, station: null },
  { rollNo: 11, admissionNo: 655, name: 'Ishani', prevDues: 0, station: null },
  { rollNo: 12, admissionNo: 650, name: 'Arvi', prevDues: 0, station: null },
  { rollNo: 13, admissionNo: 679, name: 'Arav', prevDues: 0, station: 'Jia', busFee: 550, discountBus: 50 },
  { rollNo: 14, admissionNo: 696, name: 'Avni', prevDues: 0, station: null },
  { rollNo: 15, admissionNo: 651, name: 'Harshit', prevDues: 0, station: 'Gopalpur', busFee: 600, discountBus: 0 },
  { rollNo: 16, admissionNo: 667, name: 'Rihan', prevDues: 0, station: null },
  { rollNo: 17, admissionNo: 672, name: 'Samiyra', prevDues: 5300, station: 'Jia', busFee: 600, discountBus: 0 },
  { rollNo: 18, admissionNo: 661, name: 'Sanaya', prevDues: 0, station: null },
  { rollNo: 19, admissionNo: 710, name: 'Yashika', prevDues: 0, station: null },
  { rollNo: 20, admissionNo: 660, name: 'Daksh', prevDues: 150, station: null },
  { rollNo: 21, admissionNo: 676, name: 'Gourab', prevDues: 0, station: null },
  { rollNo: 22, admissionNo: 668, name: 'Yashvi', prevDues: 0, station: null }
];

async function seedStudents() {
  try {
    console.log('Connecting to MongoDB...');
    await mongoose.connect(process.env.MONGODB_URI as string);
    console.log('Connected to MongoDB.');

    // 1. Get active session
    let activeSession = await Session.findOne({ isActive: true });
    if (!activeSession) {
      activeSession = await Session.findOne().sort({ createdAt: -1 });
    }
    if (!activeSession) {
      activeSession = new Session({ year: '2026-27', isActive: true });
      await activeSession.save();
    }
    console.log(`Using Session: ${activeSession.year} (ID: ${activeSession._id})`);

    // 2. Get or create Class 2
    let classDoc = await Class.findOne({ 
      className: { $in: ['Class 2', 'Class 2nd', 'Class II', '2nd', 'Class-2'] } 
    });
    if (!classDoc) {
      classDoc = new Class({
        className: 'Class 2',
        admissionFee: 0,
        tuitionFee: 800,
        examFee: 0,
        computerFee: 0,
        smartClassFee: 0,
        sportsFee: 0,
        ptmFine: 0,
        lateFee: 0,
        annualCharges: 0,
        otherCharges: 0
      });
      await classDoc.save();
      console.log(`Created new class document: ${classDoc.className}`);
    } else {
      console.log(`Using existing class document: ${classDoc.className} (ID: ${classDoc._id})`);
    }

    let maxAdmNo = 0;

    for (const st of class2Students) {
      if (st.admissionNo > maxAdmNo) maxAdmNo = st.admissionNo;

      // Unique identifier for student account
      const autoPhone = `std_${activeSession.year.replace('-', '')}_${st.admissionNo}`;

      // Check if user already exists
      let user = await User.findOne({ 
        $or: [
          { phone: autoPhone },
          { name: st.name, role: 'student' }
        ]
      });

      if (!user) {
        user = new User({
          phone: autoPhone,
          role: 'student',
          accessLevel: 'student',
          name: st.name,
          studentProfile: {}
        });
        await user.save();
      }

      // Check if StudentSession already exists in this session
      let studentSession = await StudentSession.findOne({
        sessionId: activeSession._id,
        $or: [
          { userId: user._id },
          { admissionNo: st.admissionNo },
          { cardNo: st.rollNo.toString(), classId: classDoc._id }
        ]
      });

      if (!studentSession) {
        studentSession = new StudentSession({
          userId: user._id,
          sessionId: activeSession._id,
          classId: classDoc._id,
          cardNo: st.rollNo.toString(),
          admissionNo: st.admissionNo,
          previousSessionDues: st.prevDues || 0,
          station: st.station || undefined,
          discountBus: st.discountBus || 0,
          dateOfAdmission: new Date()
        });
        await studentSession.save();
      } else {
        studentSession.admissionNo = st.admissionNo;
        studentSession.cardNo = st.rollNo.toString();
        studentSession.previousSessionDues = st.prevDues || 0;
        studentSession.station = st.station || undefined;
        studentSession.discountBus = st.discountBus || 0;
        await studentSession.save();
      }

      // Generate Fee structures
      await generateFeeStructuresForSession(
        studentSession, 
        classDoc.className, 
        undefined, 
        st.prevDues || 0
      );

      console.log(`✅ [Roll ${st.rollNo}] Adm No: ${st.admissionNo} | ${st.name} | Prev Dues: ₹${st.prevDues} | Station: ${st.station || 'None'}`);
    }

    // Update Admission Counter for Primary set (Class 1-5)
    await AdmissionCounter.findOneAndUpdate(
      { setKey: 'primary' },
      { $max: { lastNumber: maxAdmNo } },
      { upsert: true, new: true }
    );
    console.log(`\nUpdated Primary class set counter lastNumber to: ${maxAdmNo}`);

    console.log('\n🎉 Successfully inserted/updated all 22 students of Class 2nd!');
    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error('Error seeding Class 2nd students:', error);
    process.exit(1);
  }
}

seedStudents();
