import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import '../model/erpModels/transportRoute';
import TransportRoute from '../model/erpModels/transportRoute';
import TransportFee from '../model/erpModels/transportFee';

async function updateFees() {
  await mongoose.connect(process.env.MONGODB_URI as string);
  
  // 1. Update Gopalpur to 600
  const gopalpurRes = await TransportFee.updateMany(
    { station: { $regex: /^gopalpur$/i } },
    { $set: { amount: 600 } }
  );
  console.log(`Updated ${gopalpurRes.modifiedCount} Gopalpur station(s) to ₹600`);

  // 2. Check if Jia exists or if Juel exists
  const jiaStation = await TransportFee.findOne({ station: { $regex: /^jia$/i } });
  const juelStation = await TransportFee.findOne({ station: { $regex: /^juel$/i } });

  console.log('Jia station exists:', !!jiaStation);
  console.log('Juel station exists:', !!juelStation);

  if (juelStation) {
    console.log(`Juel found in DB (Route ID: ${juelStation.routeId}) with current fee: ${juelStation.amount}`);
  }

  // If Jia exists, update fee to 600
  if (jiaStation) {
    await TransportFee.updateOne({ _id: jiaStation._id }, { $set: { amount: 600 } });
    console.log(`Updated Jia station fee to ₹600`);
  }

  await mongoose.disconnect();
}

updateFees();
