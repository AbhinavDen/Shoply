// Tests must never send real mail or enqueue jobs in the development Redis queue.
import nodemailer from 'nodemailer';

process.env.SMTP_HOST = 'smtp.test.invalid';
process.env.SMTP_PORT = '587';
process.env.SMTP_USER = 'test-only';
process.env.SMTP_PASSWORD = 'test-only';
process.env.EMAIL_FROM = 'test@example.com';
nodemailer.createTransport = () => ({ sendMail: async (message) => ({ accepted: [message.to], rejected: [] }) });
const { emailQueue } = await import('../shared/queues/email.queue.js');
emailQueue.add = async () => ({ id: 'test-only-email-job' });
