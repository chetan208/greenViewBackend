import mongoose from 'mongoose';
import AdmissionCounter from '../../model/erpModels/admissionCounter';

export type ClassSetKey = 'PRE_PRIMARY' | 'PRIMARY' | 'MIDDLE' | 'SECONDARY' | 'SR_SECONDARY' | 'UNKNOWN';

export const getClassSetKey = (className: string): ClassSetKey => {
    if (!className) return 'UNKNOWN';
    const norm = className.trim().toUpperCase();

    // 1. Pre-Primary (Nursery, LKG, UKG, KG, Prep, Play)
    if (
        norm.includes('NUR') ||
        norm.includes('LKG') ||
        norm.includes('UKG') ||
        norm.includes('K.G') ||
        norm.includes('KG') ||
        norm.includes('PREP') ||
        norm.includes('PLAY')
    ) {
        return 'PRE_PRIMARY';
    }

    // 2. Exact match on standard Roman numerals or words
    if (norm.includes('XII') || norm.includes('CLASS 12') || norm.includes('12TH') || norm === '12' || norm.endsWith(' 12')) return 'SR_SECONDARY';
    if (norm.includes('XI') || norm.includes('CLASS 11') || norm.includes('11TH') || norm === '11' || norm.endsWith(' 11')) return 'SR_SECONDARY';
    if (norm.includes('IX') || norm.includes('CLASS 9') || norm.includes('9TH') || norm === '9' || norm.endsWith(' 9')) return 'SECONDARY';
    if (norm.includes('CLASS 10') || norm.includes('10TH') || norm === '10' || norm.endsWith(' 10') || (norm.includes('X') && !norm.includes('XI') && !norm.includes('XII') && !norm.includes('IX'))) return 'SECONDARY';

    if (norm.includes('VIII') || norm.includes('CLASS 8') || norm.includes('8TH') || norm === '8' || norm.endsWith(' 8')) return 'MIDDLE';
    if (norm.includes('VII') || norm.includes('CLASS 7') || norm.includes('7TH') || norm === '7' || norm.endsWith(' 7')) return 'MIDDLE';
    if (norm.includes('VI') || norm.includes('CLASS 6') || norm.includes('6TH') || norm === '6' || norm.endsWith(' 6')) return 'MIDDLE';

    if (norm.includes('V') || norm.includes('CLASS 5') || norm.includes('5TH') || norm === '5' || norm.endsWith(' 5')) return 'PRIMARY';
    if (norm.includes('IV') || norm.includes('CLASS 4') || norm.includes('4TH') || norm === '4' || norm.endsWith(' 4')) return 'PRIMARY';
    if (norm.includes('III') || norm.includes('CLASS 3') || norm.includes('3TH') || norm.includes('3RD') || norm === '3' || norm.endsWith(' 3')) return 'PRIMARY';
    if (norm.includes('II') || norm.includes('CLASS 2') || norm.includes('2ND') || norm === '2' || norm.endsWith(' 2')) return 'PRIMARY';
    if (norm.includes('I') || norm.includes('CLASS 1') || norm.includes('1ST') || norm === '1' || norm.endsWith(' 1')) return 'PRIMARY';

    const match = norm.match(/\b([1-9]|1[0-2])\b/);
    if (match) {
        const grade = parseInt(match[1], 10);
        if (grade >= 1 && grade <= 5) return 'PRIMARY';
        if (grade >= 6 && grade <= 8) return 'MIDDLE';
        if (grade >= 9 && grade <= 10) return 'SECONDARY';
        if (grade >= 11 && grade <= 12) return 'SR_SECONDARY';
    }

    return 'UNKNOWN';
};

/**
 * Atomically generates and increments the next admission number for a class set.
 * Stays persistent across academic sessions.
 */
export const getNextAdmissionNumber = async (
    setKey: string,
    session?: mongoose.ClientSession
): Promise<number> => {
    const counter = await AdmissionCounter.findOneAndUpdate(
        { setKey },
        { $inc: { lastNumber: 1 } },
        { returnDocument: 'after', upsert: true, session }
    );
    return counter.lastNumber;
};

/**
 * Peeks at the next admission number that would be assigned (without incrementing).
 */
export const peekNextAdmissionNumber = async (setKey: string): Promise<number> => {
    const counter = await AdmissionCounter.findOne({ setKey });
    return (counter?.lastNumber || 0) + 1;
};
