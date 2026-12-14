import express from 'express';
import { sendOtp, savePassword, login, getMe, updateMe, updateProfilePhoto, logout } from '../controllers/authController';
import { isAuthenticated } from '../middlewares/authMiddleware';
import upload from '../../../config/upload';

const router = express.Router();

router.post('/send-otp', sendOtp);
router.post('/password', savePassword);
router.post('/login', login);
router.get('/me', isAuthenticated, getMe);
router.put('/me', isAuthenticated, updateMe);
router.put('/me/photo', isAuthenticated, upload.single('photo'), updateProfilePhoto);
router.post('/logout', isAuthenticated, logout);

export default router;
