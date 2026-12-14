import { createHmac, randomInt } from 'node:crypto';

export const generateOtp = () => randomInt(100000, 1000000).toString();

export function emailOtpDigest(email: string, otp: string, purpose: 'setup' | 'reset') {
    return createHmac('sha256', process.env.RESEND_API_KEY!)
        .update(`password-${purpose}|${email}|${otp}`).digest('hex');
}

export async function sendOtpEmail(email: string, otp: string) {
    const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            from: 'Greenview <login@greenviewschool.in>',
            to: [email],
            subject: 'Green View login code',
            text: `Your Green View login code is ${otp}. It expires in 5 minutes. Use the most recent code. If you did not request this email, you can ignore it.`,
            html: `<!doctype html>
<html lang="en"><body style="margin:0;background:#f2f5f3;color:#18392f;font-family:Arial,Helvetica,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 12px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #d4e1da;border-radius:12px">
      <tr><td style="background:#174b3a;color:#ffffff;padding:24px;border-radius:12px 12px 0 0">
        <div style="font: bold 24px Georgia,serif">Green View School</div>
      </td></tr>
      <tr><td style="padding:28px 24px">
        <h1 style="margin:0 0 12px;font-size:23px">Verify your email</h1>
        <p style="margin:0 0 20px;font-size:16px;line-height:1.5">Enter this code to set your Green View password.</p>
        <div style="background:#edf6ef;border:1px solid #c7dfce;border-radius:8px;padding:18px 8px;text-align:center;font:bold 32px 'Courier New',monospace;letter-spacing:5px;color:#174b3a">${otp}</div>
        <p style="margin:16px 0 0;font-size:14px;line-height:1.5">Your code expires in <strong>5 minutes</strong>. If you requested another code, use the most recent one.</p>
      </td></tr>
      <tr><td style="border-top:1px solid #dce6e0;padding:16px 24px;color:#52655b;font-size:13px;line-height:1.5">If you didn’t request this code, you can ignore this email. Keep your sign-in code private.</td></tr>
    </table>
  </td></tr></table>
</body></html>`
        }),
        signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`Email delivery failed (HTTP ${response.status})`);
}
