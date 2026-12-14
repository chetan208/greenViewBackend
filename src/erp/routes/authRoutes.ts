import express from 'express';
import { sendOtp, verifyOtp, getMe, updateMe, updateProfilePhoto, logout } from '../controllers/authController';
import { isAuthenticated } from '../middlewares/authMiddleware';
import upload from '../../../config/upload';

const router = express.Router();

router.post('/send-otp', sendOtp);
router.post('/verify-otp', verifyOtp);
router.get('/me', isAuthenticated, getMe);
router.put('/me', isAuthenticated, updateMe);
router.put('/me/photo', isAuthenticated, upload.single('photo'), updateProfilePhoto);
router.post('/logout', isAuthenticated, logout);

export default router;
