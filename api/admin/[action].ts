import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import * as archiverNamespace from 'archiver';
const archiver = (archiverNamespace as any).default || archiverNamespace;
import fs from 'fs';
import path from 'path';

import { createAdminSession, verifyAdminAuth } from '../_lib/adminAuth.js';
import { 
  getDashboardStats, 
  listRegistrations, 
  listAllPayments, 
  updatePaymentVerification,
  getStorageMetrics,
  deleteParticipantRecord,
  deletePaymentRecord,
  purgeDatabaseData
} from '../_lib/database.js';
import { 
  isSupabaseConfigured, 
  getSupabaseAdmin 
} from '../_lib/supabaseAdmin.js';
import { generatePresignedViewUrl, isR2Configured, getObjectStream } from '../_lib/r2Client.js';
import { getFileFromMongo } from '../_lib/mongoStorage.js';
import { checkRateLimit, sanitizeNoSqlInjection } from '../_lib/rateLimit.js';

const loginSchema = z.object({
  email: z.string().min(3),
  password: z.string().min(6),
});

const verifySchema = z.object({
  payment_id: z.string().min(1),
  action: z.enum(['VERIFY', 'REJECT', 'PENDING']),
  rejection_reason: z.string().optional(),
  admin_name: z.string().optional(),
});

const CONFIGURED_ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@skyracreations.com';
const CONFIGURED_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'SkyraDirector@Runway2026';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');

  const rawAction = (req.query.action as string) || (req.url?.split('?')[0].split('/').pop() || '');
  const action = rawAction.toLowerCase();

  // 1. POST /api/admin/login
  if (action === 'login') {
    if (req.method !== 'POST') {
      return res.status(405).json({ detail: 'Method not allowed' });
    }

    const clientIp = (req.headers?.['x-forwarded-for'] as string) || req.socket?.remoteAddress || '127.0.0.1';
    const { allowed } = checkRateLimit(clientIp + ':admin_login', 5, 60);
    if (!allowed) {
      return res.status(429).json({ detail: 'Too many login attempts. Please wait 1 minute.' });
    }

    if (!sanitizeNoSqlInjection(req.body)) {
      return res.status(400).json({ detail: 'Invalid characters in login credentials.' });
    }

    try {
      const { email, password } = loginSchema.parse(req.body);
      const normalizedEmail = email.trim().toLowerCase();

      if (isSupabaseConfigured) {
        const supabase = getSupabaseAdmin();
        const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password,
        });

        if (!authError && authData.session) {
          const token = createAdminSession(normalizedEmail, 'superadmin');
          return res.status(200).json({
            success: true,
            token,
            user: {
              email: normalizedEmail,
              role: 'superadmin',
              name: 'Skyra Operations Director',
            },
          });
        }
      }

      const isEmailMatch = (normalizedEmail === CONFIGURED_ADMIN_EMAIL.toLowerCase()) || 
                           (normalizedEmail === 'admin');
      const isPasswordMatch = (password === CONFIGURED_ADMIN_PASSWORD);

      if (isEmailMatch && isPasswordMatch) {
        const token = createAdminSession(CONFIGURED_ADMIN_EMAIL, 'superadmin');
        return res.status(200).json({
          success: true,
          token,
          user: {
            email: CONFIGURED_ADMIN_EMAIL,
            role: 'superadmin',
            name: 'Skyra Operations Director',
          },
        });
      }

      return res.status(401).json({ detail: 'Invalid administrator email or password.' });
    } catch (err: any) {
      const msg = err.errors ? err.errors.map((e: any) => e.message).join(', ') : err.message;
      return res.status(400).json({ detail: msg || 'Invalid request payload.' });
    }
  }

  // All subsequent routes require Admin Auth
  const auth = verifyAdminAuth(req);
  if (!auth.valid) {
    return res.status(401).json({ detail: auth.error || 'Unauthorized' });
  }

  // 2. GET /api/admin/stats
  if (action === 'stats') {
    if (req.method !== 'GET') {
      return res.status(405).json({ detail: 'Method not allowed' });
    }
    try {
      const stats = await getDashboardStats();
      return res.status(200).json(stats);
    } catch (err: any) {
      return res.status(500).json({ detail: err.message });
    }
  }

  // 3. GET /api/admin/participants
  if (action === 'participants') {
    if (req.method !== 'GET') {
      return res.status(405).json({ detail: 'Method not allowed' });
    }
    try {
      const page = req.query.page ? Number(req.query.page) : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : undefined;
      const pagination = page ? { page, limit: limit || 20 } : undefined;
      const participants = await listRegistrations(undefined, false, pagination);

      // Generate presigned photo view URLs for participants
      if (participants && Array.isArray(participants.items)) {
        const itemsWithPhotos = await Promise.all(
          participants.items.map(async (p: any) => {
            let model_photo_url = null;
            if (p.model_photo_r2_key) {
              try {
                model_photo_url = await generatePresignedViewUrl(p.model_photo_r2_key);
              } catch {
                model_photo_url = null;
              }
            }
            return { ...p, model_photo_url };
          })
        );
        return res.status(200).json({ ...participants, items: itemsWithPhotos });
      }

      if (Array.isArray(participants)) {
        const itemsWithPhotos = await Promise.all(
          participants.map(async (p: any) => {
            let model_photo_url = null;
            if (p.model_photo_r2_key) {
              try {
                model_photo_url = await generatePresignedViewUrl(p.model_photo_r2_key);
              } catch {
                model_photo_url = null;
              }
            }
            return { ...p, model_photo_url };
          })
        );
        return res.status(200).json(itemsWithPhotos);
      }

      return res.status(200).json(participants);
    } catch (err: any) {
      return res.status(500).json({ detail: err.message });
    }
  }

  // 4. GET /api/admin/payments
  if (action === 'payments') {
    if (req.method !== 'GET') {
      return res.status(405).json({ detail: 'Method not allowed' });
    }
    try {
      const page = req.query.page ? Number(req.query.page) : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : undefined;
      const pagination = page ? { page, limit: limit || 20 } : undefined;
      const rawRes = await listAllPayments(pagination);

      // Handle paginated object { items, total, page, totalPages }
      if (rawRes && Array.isArray(rawRes.items)) {
        const paymentsWithUrls = await Promise.all(
          rawRes.items.map(async (pay: any) => {
            let view_url = '/logo.png';
            let model_photo_url = null;
            try {
              view_url = await generatePresignedViewUrl(pay.r2_object_key);
            } catch {
              view_url = '/logo.png';
            }
            const photoKey = pay.participant?.model_photo_r2_key;
            if (photoKey) {
              try {
                model_photo_url = await generatePresignedViewUrl(photoKey);
              } catch {
                model_photo_url = null;
              }
            }
            return { ...pay, view_url, model_photo_url };
          })
        );
        return res.status(200).json({
          ...rawRes,
          items: paymentsWithUrls,
        });
      }

      // Backward compatible array response
      const paymentsWithUrls = await Promise.all(
        (rawRes || []).map(async (pay: any) => {
          let view_url = '/logo.png';
          let model_photo_url = null;
          try {
            view_url = await generatePresignedViewUrl(pay.r2_object_key);
          } catch {
            view_url = '/logo.png';
          }
          const photoKey = pay.participant?.model_photo_r2_key;
          if (photoKey) {
            try {
              model_photo_url = await generatePresignedViewUrl(photoKey);
            } catch {
              model_photo_url = null;
            }
          }
          return { ...pay, view_url, model_photo_url };
        })
      );
      return res.status(200).json(paymentsWithUrls);
    } catch (err: any) {
      return res.status(500).json({ detail: err.message });
    }
  }

  // 4.5. GET /api/admin/storage-stats (MongoDB 512 MB Storage Monitoring)
  if (action === 'storage-stats') {
    if (req.method !== 'GET') {
      return res.status(405).json({ detail: 'Method not allowed' });
    }
    try {
      const storageMetrics = await getStorageMetrics();
      return res.status(200).json(storageMetrics);
    } catch (err: any) {
      return res.status(500).json({ detail: err.message });
    }
  }

  // 5. POST /api/admin/verify-payment
  if (action === 'verify-payment') {
    if (req.method !== 'POST') {
      return res.status(405).json({ detail: 'Method not allowed' });
    }

    const clientIp = (req.headers?.['x-forwarded-for'] as string) || req.socket?.remoteAddress || '127.0.0.1';

    try {
      const data = verifySchema.parse(req.body);

      if (data.action === 'REJECT' && (!data.rejection_reason || data.rejection_reason.trim().length === 0)) {
        return res.status(400).json({ detail: 'A mandatory rejection reason is required to reject a payment.' });
      }

      const adminDisplayName = data.admin_name || auth.session?.email || 'Operations Director';

      const statusToSet: 'VERIFIED' | 'REJECTED' | 'PENDING' = 
        data.action === 'VERIFY' ? 'VERIFIED' : data.action === 'REJECT' ? 'REJECTED' : 'PENDING';

      const result = await updatePaymentVerification(
        data.payment_id,
        undefined,
        statusToSet,
        adminDisplayName,
        data.rejection_reason
      );

      return res.status(200).json({
        success: true,
        message: `Payment ${data.payment_id} has been marked as ${statusToSet}.`,
        result,
      });
    } catch (err: any) {
      const msg = err.errors ? err.errors.map((e: any) => e.message).join(', ') : err.message;
      return res.status(400).json({ detail: msg });
    }
  }

  // 5.1 POST /api/admin/delete-participant
  if (action === 'delete-participant') {
    if (req.method !== 'POST') {
      return res.status(405).json({ detail: 'Method not allowed' });
    }

    try {
      const regId = req.body?.reg_id;
      if (!regId || typeof regId !== 'string') {
        return res.status(400).json({ detail: 'reg_id string is required in request body.' });
      }

      const adminEmail = auth.session?.email || 'admin@skyracreations.com';
      const result = await deleteParticipantRecord(regId, adminEmail);
      return res.status(200).json(result);
    } catch (err: any) {
      return res.status(400).json({ detail: err.message || 'Failed to delete participant record.' });
    }
  }

  // 5.2 POST /api/admin/delete-payment
  if (action === 'delete-payment') {
    if (req.method !== 'POST') {
      return res.status(405).json({ detail: 'Method not allowed' });
    }

    try {
      const paymentId = req.body?.payment_id;
      if (!paymentId || typeof paymentId !== 'string') {
        return res.status(400).json({ detail: 'payment_id string is required in request body.' });
      }

      const adminEmail = auth.session?.email || 'admin@skyracreations.com';
      const result = await deletePaymentRecord(paymentId, adminEmail);
      return res.status(200).json(result);
    } catch (err: any) {
      return res.status(400).json({ detail: err.message || 'Failed to delete payment record.' });
    }
  }

  // 5.3 POST /api/admin/purge-data (Clear temporary data & reset storage to zero)
  if (action === 'purge-data') {
    if (req.method !== 'POST') {
      return res.status(405).json({ detail: 'Method not allowed' });
    }

    try {
      const result = await purgeDatabaseData();
      return res.status(200).json(result);
    } catch (err: any) {
      return res.status(400).json({ detail: err.message || 'Failed to purge database data.' });
    }
  }

  // 6. GET /api/admin/export
  if (action === 'export') {
    if (req.method !== 'GET') {
      return res.status(405).json({ detail: 'Method not allowed' });
    }

    try {
      const [rawParticipants, rawPayments] = await Promise.all([
        listRegistrations(),
        listAllPayments(),
      ]);
      const participants: any[] = Array.isArray(rawParticipants) ? rawParticipants : (rawParticipants?.items || []);
      const allPayments: any[] = Array.isArray(rawPayments) ? rawPayments : (rawPayments?.items || []);

      const paymentsByReg = new Map<string, any[]>();
      for (const pay of allPayments) {
        const key = String(pay.reg_id || '').toUpperCase();
        if (!key) continue;
        if (!paymentsByReg.has(key)) paymentsByReg.set(key, []);
        paymentsByReg.get(key)!.push(pay);
      }
      paymentsByReg.forEach((list) => {
        list.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
      });

      const rows = [
        [
          'Registration ID',
          'Full Name',
          'Email',
          'Mobile',
          'WhatsApp',
          'City',
          'Gender',
          'Date of Birth',
          'Participation Category',
          'Height',
          'Instagram',
          'Total Fee (INR)',
          'Verified Amount Paid (INR)',
          'Outstanding Balance (INR)',
          'Registration Status',
          'Payment Count',
          'Payment Breakdown',
          'All UTR References',
          'Model Photo Key',
          'Terms Version',
          'Registration Date',
        ],
        ...participants.map((p: any) => {
          const pPays = paymentsByReg.get(String(p.reg_id || '').toUpperCase()) || [];
          const breakdown = pPays
            .map((pay, idx) => `#${idx + 1}: Rs.${pay.amount} (${pay.payment_type === 'INITIAL_REGISTRATION' ? 'Initial' : 'Balance'} - ${pay.status})`)
            .join(' | ');
          const utrs = pPays.map((pay, idx) => `#${idx + 1}: ${pay.transaction_id}`).join(' | ');

          return [
            p.reg_id,
            p.full_name,
            p.email,
            p.mobile,
            p.whatsapp,
            p.city,
            p.gender,
            p.dob,
            p.category,
            p.height || '',
            p.instagram || '',
            p.total_fee,
            p.amount_paid,
            p.balance_due,
            p.status,
            pPays.length,
            breakdown,
            utrs,
            p.model_photo_r2_key || '',
            p.terms_version || '2026.2',
            p.created_at,
          ];
        }),
      ];

      const csvContent = rows
        .map((row) =>
          row
            .map((cell: any) => {
              const str = String(cell ?? '').replace(/"/g, '""');
              return `"${str}"`;
            })
            .join(',')
        )
        .join('\n');

      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="skyra_registry_${Date.now()}.csv"`);
      return res.status(200).send(csvContent);
    } catch (err: any) {
      return res.status(500).json({ detail: err.message });
    }
  }

  // 7. GET /api/admin/download-zip
  if (action === 'download-zip') {
    if (req.method !== 'GET') {
      return res.status(405).json({ detail: 'Method not allowed' });
    }

    const downloadType = ((req.query.type as string) || 'all').toLowerCase(); // 'all', 'photos', 'receipts'
    const selectedKeys = req.query.keys ? (req.query.keys as string).split(',').map((k: string) => k.trim()).filter(Boolean) : null;

    try {
      const archive = archiver('zip', { zlib: { level: 9 } });
      
      let filename = `skyra_assets_all_${Date.now()}.zip`;
      if (downloadType === 'photos') {
        filename = `skyra_model_photos_${Date.now()}.zip`;
      } else if (downloadType === 'receipts') {
        filename = `skyra_payment_receipts_${Date.now()}.zip`;
      }

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

      archive.pipe(res);

      // Robust binary retrieval helper: checks MongoDB Atlas first, then Cloudflare R2
      const getFileBuffer = async (key: string): Promise<{ buffer: Buffer; mimeType: string } | null> => {
        if (!key) return null;
        const cleanKey = decodeURIComponent(key).replace(/^\/+/, '');
        try {
          const mongoFile = await getFileFromMongo(cleanKey);
          if (mongoFile && mongoFile.buffer && mongoFile.buffer.length > 0) {
            return { buffer: mongoFile.buffer, mimeType: mongoFile.mimeType };
          }
        } catch (err) {
          console.warn(`MongoDB retrieval error for ${key}:`, err);
        }

        if (isR2Configured) {
          try {
            const stream = await getObjectStream(cleanKey);
            if (stream) {
              const chunks: Buffer[] = [];
              for await (const chunk of stream as any) {
                chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
              }
              return { buffer: Buffer.concat(chunks), mimeType: 'image/jpeg' };
            }
          } catch (err) {
            console.warn(`R2 retrieval error for ${key}:`, err);
          }
        }
        return null;
      };

      const manifestEntries: string[] = [
        '=========================================================================',
        'SKYRA CREATIONS • RUNWAY SHOW 2026 OFFICIAL CANDIDATE AUDIT ARCHIVE',
        `Export Timestamp : ${new Date().toISOString()}`,
        `Archive Package  : ${downloadType.toUpperCase()}`,
        '=========================================================================\n',
      ];

      // 1. Process specific selected keys if explicitly requested
      if (selectedKeys && selectedKeys.length > 0) {
        manifestEntries.push('REQUESTED KEYS INCLUDED:\n');
        for (const key of selectedKeys) {
          const fileData = await getFileBuffer(key);
          if (fileData) {
            const isPhoto = key.includes('photos') || key.includes('portrait');
            const folderPrefix = isPhoto ? 'model_photos/' : 'payment_receipts/';
            const base = path.basename(key);
            const entryPath = `${folderPrefix}${base}`;
            archive.append(fileData.buffer, { name: entryPath });
            manifestEntries.push(`[${isPhoto ? 'MODEL PHOTO' : 'RECEIPT'}] ${entryPath} (${fileData.buffer.length} bytes)`);
          }
        }
      } else {
        // Query database registrations and payments
        const rawParticipants = await listRegistrations();
        const participantsList: any[] = Array.isArray(rawParticipants) ? rawParticipants : (rawParticipants?.items || []);
        const participantMap = new Map<string, any>();
        participantsList.forEach((p) => {
          if (p?.reg_id) participantMap.set(p.reg_id, p);
        });

        const rawPayments = await listAllPayments();
        const paymentsList: any[] = Array.isArray(rawPayments) ? rawPayments : (rawPayments?.items || []);

        let photoCount = 0;
        let receiptCount = 0;

        // 2. Folder A: Model Photos (model_photos/)
        if (downloadType === 'all' || downloadType === 'photos') {
          manifestEntries.push('-------------------------------------------------------------------------');
          manifestEntries.push('1. MODEL PHOTOGRAPHS (Folder: model_photos/)');
          manifestEntries.push('-------------------------------------------------------------------------');

          for (const p of participantsList) {
            if (p.model_photo_r2_key) {
              const fileData = await getFileBuffer(p.model_photo_r2_key);
              if (fileData) {
                const safeName = (p.full_name || 'Participant').replace(/[^a-zA-Z0-9_-]/g, '_');
                const safeRegId = (p.reg_id || 'UNKNOWN').replace(/[^a-zA-Z0-9_-]/g, '_');
                const extMatch = p.model_photo_r2_key.match(/\.([a-zA-Z0-9]+)$/);
                const ext = extMatch ? extMatch[1].toLowerCase() : (fileData.mimeType.includes('png') ? 'png' : 'jpg');

                const entryPath = downloadType === 'all' 
                  ? `model_photos/${safeRegId}_${safeName}_portrait.${ext}`
                  : `${safeRegId}_${safeName}_portrait.${ext}`;

                archive.append(fileData.buffer, { name: entryPath });
                photoCount++;
                manifestEntries.push(`✓ [${safeRegId}] ${p.full_name} (${p.category || 'General'}) -> ${entryPath} [${fileData.buffer.length} bytes]`);
              }
            }
          }
          manifestEntries.push(`Total Model Photographs archived: ${photoCount}\n`);
        }

        // 3. Folder B: Payment Receipts (payment_receipts/)
        if (downloadType === 'all' || downloadType === 'receipts') {
          manifestEntries.push('-------------------------------------------------------------------------');
          manifestEntries.push('2. PAYMENT RECEIPTS (Folder: payment_receipts/)');
          manifestEntries.push('-------------------------------------------------------------------------');

          for (const pay of paymentsList) {
            if (pay.r2_object_key) {
              const fileData = await getFileBuffer(pay.r2_object_key);
              if (fileData) {
                const p = participantMap.get(pay.reg_id) || pay.participant || {};
                const safeName = (p.full_name || 'Participant').replace(/[^a-zA-Z0-9_-]/g, '_');
                const safeRegId = (pay.reg_id || 'UNKNOWN').replace(/[^a-zA-Z0-9_-]/g, '_');
                const safeUtr = (pay.transaction_id || 'UTR').replace(/[^a-zA-Z0-9_-]/g, '_');
                const extMatch = pay.r2_object_key.match(/\.([a-zA-Z0-9]+)$/);
                const ext = extMatch ? extMatch[1].toLowerCase() : (fileData.mimeType.includes('png') ? 'png' : 'jpg');

                const entryPath = downloadType === 'all'
                  ? `payment_receipts/${safeRegId}_${safeName}_receipt_${pay.amount || 0}_${safeUtr}.${ext}`
                  : `${safeRegId}_${safeName}_receipt_${pay.amount || 0}_${safeUtr}.${ext}`;

                archive.append(fileData.buffer, { name: entryPath });
                receiptCount++;
                manifestEntries.push(`✓ [${safeRegId}] ${safeName} | Amount: ₹${pay.amount?.toLocaleString('en-IN')} | UTR: ${pay.transaction_id} -> ${entryPath} [${fileData.buffer.length} bytes]`);
              }
            }
          }
          manifestEntries.push(`Total Payment Receipts archived: ${receiptCount}\n`);
        }
      }

      // 4. Append INDEX_MANIFEST.txt to root of ZIP
      archive.append(Buffer.from(manifestEntries.join('\n'), 'utf-8'), { name: 'INDEX_MANIFEST.txt' });

      await archive.finalize();
    } catch (err: any) {
      if (!res.headersSent) {
        return res.status(500).json({ detail: err.message });
      }
    }
    return;
  }

  return res.status(404).json({ detail: `Admin action '${action}' not found.` });
}
