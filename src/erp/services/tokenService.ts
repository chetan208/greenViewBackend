import jwt from 'jsonwebtoken';
import { IUser } from '../../model/erpModels/user';

const JWT_SECRET = process.env.JWT_SECRET || 'fallback_secret_for_dev';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';

export interface TokenPayload {
    userId: string;
    sessionVersion?: number;
    phone?: string;
    role: string;
    accessLevel?: string;
    post?: string;
}

export const generateToken = (user: IUser): string => {
    const payload: TokenPayload = {
        userId: user._id.toString(),
        sessionVersion: user.sessionVersion ?? 0,
        phone: user.phone,
        role: user.role,
        accessLevel: user.accessLevel,
        post: user.staffProfile?.post
    };

    return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'] });
};

export const verifyToken = (token: string): TokenPayload | null => {
    try {
        return jwt.verify(token, JWT_SECRET) as TokenPayload;
    } catch (error) {
        return null;
    }
};
