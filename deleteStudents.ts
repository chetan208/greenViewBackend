import mongoose from 'mongoose';
import dotenv from 'dotenv';
dotenv.config();

const mongoURI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/greenview';

async function deleteData() {
    try {
        await mongoose.connect(mongoURI);
        console.log('Connected to MongoDB.');

        const usersRes = await mongoose.connection.collection('users').deleteMany({ role: 'student' });
        console.log(`Deleted ${usersRes.deletedCount} students from Users collection.`);

        const sessionsRes = await mongoose.connection.collection('studentsessions').deleteMany({});
        console.log(`Deleted ${sessionsRes.deletedCount} records from StudentSessions collection.`);

        const feesRes = await mongoose.connection.collection('feestructures').deleteMany({});
        console.log(`Deleted ${feesRes.deletedCount} records from FeeStructures collection.`);

        const paymentsRes = await mongoose.connection.collection('payments').deleteMany({});
        console.log(`Deleted ${paymentsRes.deletedCount} records from Payments collection.`);

        const appsRes = await mongoose.connection.collection('admissionapplications').deleteMany({});
        console.log(`Deleted ${appsRes.deletedCount} records from AdmissionApplications collection.`);

        const logsRes = await mongoose.connection.collection('feeautomationlogs').deleteMany({});
        console.log(`Deleted ${logsRes.deletedCount} records from FeeAutomationLogs collection.`);
        
        console.log('All student related data deleted successfully.');
        process.exit(0);
    } catch (err) {
        console.error('Error:', err);
        process.exit(1);
    }
}

deleteData();
