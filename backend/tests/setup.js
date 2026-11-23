// Signup sends mail: every backend test must use dummy SMTP and a local transport.
import nodemailer from 'nodemailer';

process.env.SMTP_HOST = 'smtp.test.invalid';
process.env.SMTP_PORT = '587';
process.env.SMTP_USER = 'test-only';
process.env.SMTP_PASSWORD = 'test-only';
process.env.EMAIL_FROM = 'test@example.com';
nodemailer.createTransport = () => ({ sendMail: async (message) => ({ accepted: [message.to], rejected: [] }) });
