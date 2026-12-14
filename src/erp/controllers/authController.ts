import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Request, Response } from 'express';
import User from '../../model/erpModels/user';
import { generateOtp, emailOtpDigest, sendOtpEmail } from '../services/otpService';
import { generateToken } from '../services/tokenService';
import { getNextCloudinaryInstance, getCloudinaryInstanceByName } from '../../../config/cloudinary';

const deriveKey = promisify(scrypt);

function normalizeEmail(value: unknown) {
    if (typeof value !== 'string') return '';
    const email = value.trim().toLowerCase();
    return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '';
}

// Legacy staff records can have mixed-case addresses. Shared addresses cannot identify one account.
async function findStaff(email: string) {
    const users = await User.find({ email, role: 'user', isActive: true })
        .collation({ locale: 'en', strength: 2 }).select('+passwordHash').limit(2);
    return users.length === 1 ? users[0] : null;
}

export const sendOtp = async (req: Request, res: Response): Promise<void> => {
    try {
        const email = normalizeEmail(req.body?.email);
        if (!email) {
            res.status(400).json({ success: false, message: 'Enter a valid email address.' });
            return;
        }
        const staff = await findStaff(email);
        if (!staff) {
            res.status(403).json({ success: false, message: 'We could not match this email to an active account. Please contact the school admin.' });
            return;
        }
        const purpose = req.body.purpose;
        if (purpose !== 'setup' && purpose !== 'reset') {
            res.status(400).json({ success: false, message: 'Choose password setup or reset.' });
            return;
        }
        if (purpose === 'setup' && staff.passwordHash) {
            res.status(409).json({ success: false, message: 'A password already exists. Sign in or choose Forgot password.' });
            return;
        }
        if (!process.env.RESEND_API_KEY) {
            res.status(503).json({ success: false, message: 'Email login is awaiting configuration.' });
            return;
        }
        const code = generateOtp();
        const digest = emailOtpDigest(email, code, purpose);
        const now = Date.now();
        const validityMs = 5 * 60_000;
        const cooldownMs = 30_000;
        const reservation = await User.updateOne({
            _id: staff._id,
            $or: [{ otpExpiry: null }, { otpExpiry: { $lte: new Date(now + validityMs - cooldownMs) } }]
        }, { $set: { otp: digest, otpExpiry: new Date(now + validityMs) } });
        if (!reservation.matchedCount) {
            const pending = await User.findById(staff._id).select('otpExpiry');
            const retryAfter = Math.max(1, Math.ceil(((pending?.otpExpiry?.getTime() ?? now) - validityMs + cooldownMs - Date.now()) / 1000));
            res.set('Retry-After', String(retryAfter)).status(429).json({
                success: false, retryAfter, message: 'A code was recently requested. Check your inbox.'
            });
            return;
        }
        try {
            await sendOtpEmail(email, code);
        } catch (error) {
            await User.updateOne({ _id: staff._id, otp: digest }, { $unset: { otp: 1, otpExpiry: 1 } });
            throw error;
        }
        res.json({ success: true, retryAfter: Math.max(0, Math.ceil((now + cooldownMs - Date.now()) / 1000)), message: 'Check your inbox for your six-digit login code.' });
    } catch (error) {
        console.error('Send OTP error:', error);
        res.status(503).json({ success: false, message: 'Unable to send the login email. Please try again later.' });
    }
};

export const savePassword = async (req: Request, res: Response): Promise<void> => {
    try {
        const email = normalizeEmail(req.body?.email);
        if (!process.env.RESEND_API_KEY) {
            res.status(503).json({ success: false, message: 'Email login is awaiting configuration.' });
            return;
        }
        const otp = req.body?.otp;
        if (!email || typeof otp !== 'string' || !/^\d{6}$/.test(otp)) {
            res.status(400).json({ success: false, message: 'Enter your registered email and six-digit code.' });
            return;
        }
        const { password, purpose } = req.body;
        if (typeof password !== 'string' || password.length < 8 || password.length > 128 ||
            (purpose !== 'setup' && purpose !== 'reset')) {
            res.status(400).json({ success: false, message: 'Choose a password of 8 to 128 characters.' });
            return;
        }
        const staff = await findStaff(email);
        const digest = emailOtpDigest(email, otp, purpose);
        if (!staff || staff.otp !== digest || !staff.otpExpiry || staff.otpExpiry <= new Date()) {
            res.status(401).json({ success: false, message: 'Invalid or expired code.' });
            return;
        }
        const salt = randomBytes(16).toString('hex');
        const hash = await deriveKey(password, salt, 64) as Buffer;
        const updated = await User.updateOne({
            _id: staff._id, email, role: 'user', isActive: true, otp: digest, otpExpiry: { $gt: new Date() },
            ...(purpose === 'setup' ? { passwordHash: null } : {})
        }, {
            $set: { passwordHash: salt + ':' + hash.toString('hex') },
            $inc: { sessionVersion: 1 },
            $unset: { otp: 1, otpExpiry: 1 }
        }).collation({ locale: 'en', strength: 2 });
        if (!updated.modifiedCount) {
            res.status(401).json({ success: false, message: 'Request a new code and try again.' });
            return;
        }
        res.json({ success: true, message: 'Password saved. Sign in with your new password.' });
    } catch {
        res.status(500).json({ success: false, message: 'Unable to save your password.' });
    }
};

export const login = async (req: Request, res: Response): Promise<void> => {
    try {
        const email = normalizeEmail(req.body?.email);
        const password = req.body?.password;
        if (!email || typeof password !== 'string' || !password || password.length > 128) {
            res.status(400).json({ success: false, message: 'Enter your registered email and password.' });
            return;
        }
        const user = await findStaff(email);
        if (!user) {
            res.status(403).json({ success: false, message: 'We could not match this email to an active account. Please contact the school admin.' });
            return;
        }
        if (!user.passwordHash) {
            res.status(403).json({ success: false, message: 'Use Set up password to activate password login.' });
            return;
        }
        const [salt, stored] = user.passwordHash.split(':');
        const actual = await deriveKey(password, salt, 64) as Buffer;
        if (!timingSafeEqual(actual, Buffer.from(stored, 'hex'))) {
            res.status(401).json({ success: false, message: 'Incorrect password.' });
            return;
        }

        const token = generateToken(user);

        // Set HttpOnly cookie for web
        res.cookie('token', token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
            maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
        });

        res.status(200).json({
            success: true,
            message: 'Login successful',
            token, // For React Native
            user: {
                id: user._id,
                name: user.name,
                role: user.role,
                phone: user.phone,
                photoUrl: user.photoUrl,
                accessLevel: user.accessLevel,
                post: user.staffProfile?.post
            }
        });
    } catch (error) {
        console.error('Login error:', error);
        res.status(500).json({ success: false, message: 'Unable to sign in' });
    }
};

export const getMe = async (req: Request, res: Response): Promise<void> => {
    try {
        if (!req.user) {
            res.status(401).json({ success: false, message: 'Not authenticated' });
            return;
        }

        const user = await User.findById(req.user.userId).select('-otp -otpExpiry');
        if (!user) {
            res.status(404).json({ success: false, message: 'User not found' });
            return;
        }

        res.status(200).json({ success: true, user });
    } catch (error) {
        console.error('Get Me error:', error);
        res.status(500).json({ success: false, message: 'Failed to get profile' });
    }
};

export const updateMe = async (req: Request, res: Response): Promise<void> => {
    try {
        if (!req.user) {
            res.status(401).json({ success: false, message: 'Not authenticated' });
            return;
        }

        const { name, photoUrl, photoPublicId, staffProfile } = req.body;
        const updateData: any = {};
        
        if (name !== undefined) updateData.name = name;
        if (photoUrl !== undefined) updateData.photoUrl = photoUrl;
        if (photoPublicId !== undefined) updateData.photoPublicId = photoPublicId;
        
        // Prevent changing accessLevel, employeeId, or isPrincipal through this route
        if (staffProfile !== undefined) {
            updateData['staffProfile.subject'] = staffProfile.subject;
            updateData['staffProfile.department'] = staffProfile.department;
        }

        const user = await User.findByIdAndUpdate(
            req.user.userId,
            { $set: updateData },
            { returnDocument: 'after', runValidators: true }
        ).select('-otp -otpExpiry');

        if (!user) {
            res.status(404).json({ success: false, message: 'User not found' });
            return;
        }

        res.status(200).json({ success: true, message: 'Profile updated successfully', user });
    } catch (error) {
        console.error('Update Me error:', error);
        res.status(500).json({ success: false, message: 'Failed to update profile' });
    }
};
export const updateProfilePhoto = async (req: Request, res: Response): Promise<void> => {
    try {
        if (!req.user) {
            res.status(401).json({ success: false, message: 'Not authenticated' });
            return;
        }

        if (!req.file) {
            res.status(400).json({ success: false, message: 'No photo provided' });
            return;
        }

        const user = await User.findById(req.user.userId);
        if (!user) {
            res.status(404).json({ success: false, message: 'User not found' });
            return;
        }

        // Delete old photo if it exists
        if (user.photoPublicId && user.cloudName) {
            const instance = getCloudinaryInstanceByName(user.cloudName);
            if (instance) {
                try {
                    await instance.cloudinary.uploader.destroy(user.photoPublicId);
                } catch (error) {
                    console.error('Failed to delete old profile photo:', error);
                }
            }
        }

        // Upload new photo
        const { cloudinary, cloud_name } = getNextCloudinaryInstance();
        const uploadResult = await cloudinary.uploader.upload(req.file.path, {
            folder: 'greenview/profiles',
            resource_type: 'image',
        });

        // Update user
        user.photoUrl = uploadResult.secure_url;
        user.photoPublicId = uploadResult.public_id;
        user.cloudName = cloud_name;
        await user.save();

        res.status(200).json({ success: true, message: 'Photo updated successfully', user });
    } catch (error) {
        console.error('Update Profile Photo error:', error);
        res.status(500).json({ success: false, message: 'Failed to update photo' });
    }
};

export const logout = async (req: Request, res: Response): Promise<void> => {
    try {
        res.clearCookie('token');
        res.status(200).json({ success: true, message: 'Logged out successfully' });
    } catch (error) {
        console.error('Logout error:', error);
        res.status(500).json({ success: false, message: 'Failed to logout' });
    }
};
