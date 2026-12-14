import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import '../model/erpModels/transportRoute';
import TransportRoute from '../model/erpModels/transportRoute';
import TransportFee from '../model/erpModels/transportFee';

async function check() {
  await mongoose.connect(process.env.MONGODB_URI as string);
  console.log('Registered Models:', mongoose.modelNames());
  const stations = await TransportFee.find().populate('routeId');
  console.log('--- ALL STATIONS IN DB ---');
  stations.forEach(s => {
    const rName = s.routeId ? (s.routeId as any).routeName : 'No Route';
    console.log('ID: ' + s._id + ' | Station: ' + s.station + ' | Fee: ' + s.amount + ' | Route: ' + rName);
  });
  await mongoose.disconnect();
}
check();
