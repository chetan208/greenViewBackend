import mongoose, { Schema, Document } from 'mongoose';

export interface IAdmissionCounter extends Document {
    setKey: string;
    lastNumber: number;
    createdAt: Date;
    updatedAt: Date;
}

const admissionCounterSchema = new Schema<IAdmissionCounter>({
    setKey: { type: String, required: true, unique: true, index: true },
    lastNumber: { type: Number, default: 0, required: true },
}, { timestamps: true });

const AdmissionCounter = mongoose.model<IAdmissionCounter>('AdmissionCounter', admissionCounterSchema);
export default AdmissionCounter;
