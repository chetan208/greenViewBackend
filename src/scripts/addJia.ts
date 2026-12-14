import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import '../model/erpModels/transportRoute';
import TransportRoute from '../model/erpModels/transportRoute';
import TransportFee from '../model/erpModels/transportFee';

async function addJiaToRoute1() {
  await mongoose.connect(process.env.MONGODB_URI as string);
  
  // Find Route 1
  const route1 = await TransportRoute.findOne({ routeName: { $regex: /Route 1/i } });
  if (!route1) {
    console.error('Route 1 not found in DB');
    process.exit(1);
  }

  // Count existing stations in Route 1 to determine order
  const existingStations = await TransportFee.find({ routeId: route1._id }).sort({ order: 1 });
  const nextOrder = existingStations.length;

  console.log(`Current stations in Route 1 (${route1.routeName}):`);
  existingStations.forEach(s => console.log(`  - [Order ${s.order}]: ${s.station} (Fee: ₹${s.amount})`));

  // Check if Jia already exists in Route 1
  let jia = await TransportFee.findOne({ routeId: route1._id, station: { $regex: /^jia$/i } });
  if (jia) {
    jia.amount = 600;
    jia.order = nextOrder;
    await jia.save();
    console.log(`Updated existing Jia station in Route 1 to ₹600 (Order: ${jia.order})`);
  } else {
    jia = new TransportFee({
      station: 'Jia',
      amount: 600,
      routeId: route1._id,
      routeNumber: 'Route 1',
      routeCode: 'R1',
      order: nextOrder
    });
    await jia.save();
    console.log(`Created new station Jia in Route 1 (Order: ${nextOrder}, Fee: ₹600)`);
  }

  // Update Route 1 description to include Jia
  route1.routeName = 'Route 1 (Juel – Jia)';
  route1.description = 'Transit: Juel – Jugher – Kharti – Kudan – Diyala – Jia';
  await route1.save();
  console.log('Updated Route 1 name and description:', route1.routeName, '|', route1.description);

  console.log('\n--- VERIFYING ROUTE 1 ALL STATIONS ---');
  const allRoute1Stations = await TransportFee.find({ routeId: route1._id }).sort({ order: 1 });
  allRoute1Stations.forEach(s => console.log(`  - [Order ${s.order}]: ${s.station} (Fee: ₹${s.amount})`));

  await mongoose.disconnect();
}

addJiaToRoute1();
