import dotenv from 'dotenv';
dotenv.config();

import mongoose from 'mongoose';
import TransportRoute from '../model/erpModels/transportRoute';
import TransportFee from '../model/erpModels/transportFee';

const routesData = [
  {
    routeName: "Route 1 (Juel – Diyala)",
    description: "Transit: Juel – Jugher – Kharti – Kudan – Diyala",
    stations: [
      "Juel",
      "Jugher",
      "Kharti",
      "Kudan",
      "Diyala"
    ]
  },
  {
    routeName: "Route 2 (Ghiyarta – Dadh Jhikla)",
    description: "Transit: Ghiyarta – Gopalpur – via Chamotu – Up-Dadh – Dadh Jhikla",
    stations: [
      "Ghiyarta",
      "Gopalpur",
      "Chamotu",
      "Up-Dadh",
      "Dadh Jhikla"
    ]
  },
  {
    routeName: "Route 3 (Lambapatt – Up Dadh)",
    description: "Transit: Lambapatt – Nagri – Gopalpur – Badsar – Up Dadh",
    stations: [
      "Lambapatt",
      "Nagri",
      "Gopalpur",
      "Badsar",
      "Up Dadh"
    ]
  },
  {
    routeName: "Route 4 (Badoi – Patola)",
    description: "Transit: Badoi – Padder – Jadrangal – Patola",
    stations: [
      "Badoi",
      "Padder",
      "Jadrangal",
      "Patola"
    ]
  },
  {
    routeName: "Route 5 (Pathiar – Lakhamandal)",
    description: "Transit: Pathiar – Majhetlu – Malan – Ambari – Lakhamandal",
    stations: [
      "Pathiar",
      "Majhetlu",
      "Malan",
      "Ambari",
      "Lakhamandal"
    ]
  },
  {
    routeName: "Route 6 (Dadh Jhikla – Kaswa)",
    description: "Transit: Dadh Jhikla – Pathan – Tamberhar – Kaswa",
    stations: [
      "Dadh Jhikla",
      "Pathan",
      "Tamberhar",
      "Kaswa"
    ]
  }
];

async function seedRoutes() {
  try {
    const mongoUri = process.env.MONGODB_URI;
    if (!mongoUri) {
      console.error('MONGODB_URI not set in environment');
      process.exit(1);
    }

    console.log('Connecting to MongoDB...');
    await mongoose.connect(mongoUri);
    console.log('Connected to MongoDB.');

    // Drop old station_1 index if it exists in transportfees collection
    try {
      await mongoose.connection.collection('transportfees').dropIndex('station_1');
      console.log('Dropped legacy unique index station_1 from transportfees');
    } catch (e: any) {
      // Index might not exist, ignore
    }

    // Delete existing routes and stations
    console.log('Clearing old transport routes and stations...');
    await TransportFee.deleteMany({});
    await TransportRoute.deleteMany({});

    console.log('Inserting 6 new routes and stations in exact order...');
    for (let rIdx = 0; rIdx < routesData.length; rIdx++) {
      const r = routesData[rIdx];
      const newRoute = new TransportRoute({
        routeName: r.routeName,
        description: r.description,
        isActive: true
      });
      await newRoute.save();
      console.log(`Created Route: ${newRoute.routeName} (ID: ${newRoute._id})`);

      for (let sIdx = 0; sIdx < r.stations.length; sIdx++) {
        const stationName = r.stations[sIdx];
        const newStation = new TransportFee({
          station: stationName,
          amount: 0,
          routeId: newRoute._id,
          routeNumber: `Route ${rIdx + 1}`,
          routeCode: `R${rIdx + 1}`,
          order: sIdx
        });
        await newStation.save();
        console.log(`  -> Added Station [Order ${sIdx}]: ${stationName}`);
      }
    }

    console.log('Successfully seeded all 6 transport routes and stations!');
    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error('Error during seeding:', error);
    process.exit(1);
  }
}

seedRoutes();
