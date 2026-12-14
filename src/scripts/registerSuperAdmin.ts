import dotenv from 'dotenv';
dotenv.config();

import mongoose from 'mongoose';
import User from '../model/erpModels/user';

async function registerSuperAdmin() {
  try {
    console.log('Connecting to MongoDB...');
    await mongoose.connect(process.env.MONGODB_URI as string);
    console.log('Connected to MongoDB.');

    const phone = '7018152657';

    let user = await User.findOne({ phone, role: 'user' });
    if (user) {
      console.log('User already exists:', user.name, user.phone, 'Role:', user.role, 'AccessLevel:', user.accessLevel);
      user.role = 'user';
      user.accessLevel = 'superadmin';
      user.isActive = true;
      await user.save();
      console.log('Updated existing user to Superadmin/Owner role successfully!');
    } else {
      user = new User({
        phone,
        role: 'user',
        accessLevel: 'superadmin',
        name: 'School Owner / Super Admin',
        isActive: true,
        staffProfile: {
          isPrincipal: true,
          post: 'Owner / Super Admin',
          department: 'Administration'
        }
      });
      await user.save();
      console.log('Created new Superadmin user:', user.name, user.phone, 'AccessLevel:', user.accessLevel);
    }

    console.log('\n--- VERIFYING USER ---');
    const verified = await User.findOne({ phone, role: 'user' }).select('-otp -otpExpiry');
    console.log(verified);

    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error('Error registering superadmin:', error);
    process.exit(1);
  }
}

registerSuperAdmin();
