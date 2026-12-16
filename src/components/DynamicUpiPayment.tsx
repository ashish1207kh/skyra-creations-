import React, { useState, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { QRCodeSVG } from 'qrcode.react';
import { 
  Check, 
  Copy, 
  Smartphone, 
  QrCode, 
  ShieldCheck, 
  ExternalLink, 
  AlertCircle,
  Phone,
  Sparkles,
  Download,
  X
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { PaymentInfo } from '../types/index';

import gpayLogo from '../assets/payment-apps/gpay.png';
import phonepeLogo from '../assets/payment-apps/phonepe-icon.png';
import paytmLogo from '../assets/payment-apps/paytm-white.png';
import bhimLogo from '../assets/payment-apps/bhim-mark-white.png';

// High-fidelity official payment app brand icons matching official brand assets
const GooglePayIcon = ({ className = "h-5 w-auto" }: { className?: string }) => (
  <img
    src={gpayLogo}
    alt="Google Pay"
    className={`${className} object-contain`}
    loading="eager"
  />
);

const PhonePeIcon = ({ className = "h-5 w-auto" }: { className?: string }) => (
  <img
    src={phonepeLogo}
    alt="PhonePe"
    className={`${className} object-contain`}
    loading="eager"
  />
);

const PaytmIcon = ({ className = "h-4 w-auto" }: { className?: string }) => (
  <img
    src={paytmLogo}
    alt="Paytm"
    className={`${className} object-contain`}
    loading="eager"
  />
);

const BhimIcon = ({ className = "h-4 w-auto" }: { className?: string }) => (
  <img
    src={bhimLogo}
    alt="BHIM UPI"
    className={`${className} object-contain`}
    loading="eager"
  />
);

const UpiBrandIcon = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} viewBox="0 0 32 32" fill="none">
    <rect width="32" height="32" rx="6" fill="#1A1C24" stroke="rgba(255,255,255,0.15)" />
    <path d="M19 8l6 8-6 8h-4.5l6-8-6-8H19z" fill="#00A859" />
    <path d="M12.5 8l6 8-6 8H8l6-8-6-8h4.5z" fill="#F47920" />
  </svg>
);

export interface DynamicUpiPaymentProps {
  amount: number;
  paymentInfo?: PaymentInfo | null;
  registrationId?: string;
  paymentType?: 'INITIAL_REGISTRATION' | 'BALANCE_PAYMENT';
  onTransactionReferenceGenerated?: (ref: string) => void;
  showModalTrigger?: boolean;
}

export default function DynamicUpiPayment({
  amount,
  paymentInfo,
  registrationId,
  paymentType = 'INITIAL_REGISTRATION',
  onTransactionReferenceGenerated,
  showModalTrigger = true,
}: DynamicUpiPaymentProps) {
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [copiedMobile, setCopiedMobile] = useState(false);
  const [copiedAmount, setCopiedAmount] = useState(false);
  const [downloadingQr, setDownloadingQr] = useState(false);
  const [appOpenNotice, setAppOpenNotice] = useState<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const qrContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isModalOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isModalOpen]);

  // Recipient details from server/owner configuration (STRICTLY PRESERVED)
  const upiId = paymentInfo?.upi_id || 'sri.469512-1@oksbi';
  const upiName = paymentInfo?.upi_name || 'B Sriram';
  const associatedMobile = paymentInfo?.associated_mobile || '9342049287';

  // Generate unique payment note reference for admin reconciliation
  const paymentReference = useMemo(() => {
    const timestamp = Date.now().toString(36).toUpperCase();
    const random = Math.floor(1000 + Math.random() * 9000);
    const prefix = registrationId ? registrationId.replace(/[^A-Z0-9]/gi, '') : 'SKYRA';
    const ref = `SC-${prefix.slice(-4)}-${timestamp}${random}`;
    if (onTransactionReferenceGenerated) {
      onTransactionReferenceGenerated(ref);
    }
    return ref;
  }, [registrationId, amount, paymentType]);

  const paymentDescription = useMemo(() => {
    const tag = paymentType === 'BALANCE_PAYMENT' ? 'Balance Fee' : 'Token Advance';
    const reg = registrationId ? ` ${registrationId}` : '';
    return `SKYRA CREATIONS ${tag}${reg}`.trim();
  }, [paymentType, registrationId]);

  // Clean RFC-3986 (%20) NPCI P2P UPI query string (avoids '+' encoding and unsigned merchant 'tr'/'aid' rejections in PhonePe/Paytm/CRED/BHIM)
  const upiQuery = useMemo(() => {
    const formattedAmount = Number(amount || 0).toFixed(2);
    const parts = [
      `pa=${encodeURIComponent(upiId)}`,
      `pn=${encodeURIComponent(upiName)}`,
      `am=${encodeURIComponent(formattedAmount)}`,
      `cu=INR`,
      `tn=${encodeURIComponent(paymentDescription)}`,
    ];
    return parts.join('&');
  }, [upiId, upiName, amount, paymentDescription]);

  const upiUri = useMemo(() => `upi://pay?${upiQuery}`, [upiQuery]);

  // Deep-link intent handlers for specific apps (compatible with Android & iOS)
  const handleLaunchUpi = (app: 'gpay' | 'phonepe' | 'paytm' | 'bhim' | 'other') => {
    const isAndroid = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
    let deepLink = upiUri;
    let appLabel = 'UPI App';

    if (app === 'gpay') {
      appLabel = 'Google Pay';
      deepLink = `tez://upi/pay?${upiQuery}`;
    } else if (app === 'phonepe') {
      appLabel = 'PhonePe';
      deepLink = isAndroid
        ? `intent://pay?${upiQuery}#Intent;scheme=upi;package=com.phonepe.app;end`
        : `phonepe://pay?${upiQuery}`;
    } else if (app === 'paytm') {
      appLabel = 'Paytm';
      deepLink = isAndroid
        ? `intent://pay?${upiQuery}#Intent;scheme=upi;package=net.one97.paytm;end`
        : `paytmmp://pay?${upiQuery}`;
    } else if (app === 'bhim') {
      appLabel = 'BHIM';
      deepLink = isAndroid
        ? `intent://pay?${upiQuery}#Intent;scheme=upi;package=in.org.npci.upiapp;end`
        : `upi://pay?${upiQuery}`;
    } else {
      appLabel = 'UPI App';
      deepLink = upiUri;
    }

    setAppOpenNotice(
      `Opening ${appLabel} for ₹${amount.toLocaleString('en-IN')}. If your app shows a security warning or closes back to this page, tap "SAVE QR IMAGE" above and choose "Upload from Gallery" inside ${appLabel}, OR pay directly to UPI ID ${upiId} / mobile ${associatedMobile}.`
    );

    const link = document.createElement('a');
    link.href = deepLink;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleCopyUpi = () => {
    navigator.clipboard.writeText(upiId);
    setCopiedUpi(true);
    setTimeout(() => setCopiedUpi(false), 2500);
  };

  const handleCopyMobile = () => {
    navigator.clipboard.writeText(associatedMobile);
    setCopiedMobile(true);
    setTimeout(() => setCopiedMobile(false), 2500);
  };

  const handleCopyAmount = () => {
    navigator.clipboard.writeText(String(amount));
    setCopiedAmount(true);
    setTimeout(() => setCopiedAmount(false), 2500);
  };

  // Export crisp high-contrast PNG QR card so mobile users can "Scan from Gallery" inside GPay/PhonePe/Paytm
  const handleDownloadQrPng = () => {
    const svgEl = qrContainerRef.current?.querySelector('svg');
    if (!svgEl) return;
    setDownloadingQr(true);

    try {
      const serializer = new XMLSerializer();
      const svgStr = serializer.serializeToString(svgEl);
      const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(svgBlob);
      const img = new Image();

      img.onload = () => {
        const canvas = document.createElement('canvas');
        const width = 720;
        const height = 880;
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);

          ctx.fillStyle = '#0B0C10';
          ctx.fillRect(0, 0, width, 110);

          ctx.fillStyle = '#C6FF00';
          ctx.font = 'bold 28px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('SKYRA CREATIONS — OFFICIAL UPI QR', width / 2, 52);

          ctx.fillStyle = '#FFFFFF';
          ctx.font = '600 22px monospace';
          ctx.fillText(`PAYABLE: Rs. ${Number(amount).toLocaleString('en-IN')}`, width / 2, 90);

          ctx.drawImage(img, 110, 150, 500, 500);

          ctx.fillStyle = '#111827';
          ctx.font = 'bold 26px sans-serif';
          ctx.fillText(`Payee: ${upiName}`, width / 2, 705);

          ctx.fillStyle = '#374151';
          ctx.font = 'bold 24px monospace';
          ctx.fillText(upiId, width / 2, 750);

          ctx.fillStyle = '#4B5563';
          ctx.font = '20px sans-serif';
          ctx.fillText('Open GPay / PhonePe / Paytm -> Scan QR -> Upload from Gallery', width / 2, 815);

          const pngUrl = canvas.toDataURL('image/png');
          const dlLink = document.createElement('a');
          dlLink.href = pngUrl;
          dlLink.download = `Skyra-UPI-QR-Rs${amount}.png`;
          document.body.appendChild(dlLink);
          dlLink.click();
          document.body.removeChild(dlLink);
        }
        URL.revokeObjectURL(url);
        setDownloadingQr(false);
      };

      img.onerror = () => {
        URL.revokeObjectURL(url);
        setDownloadingQr(false);
      };

      img.src = url;
    } catch {
      setDownloadingQr(false);
    }
  };

  const paymentButtons = (
    <div className="space-y-3">
      <div className="flex items-center justify-between font-mono-editorial text-[10px] tracking-widest text-[#BFC3C7]">
        <span>INSTANT 1-TAP CHECKOUT</span>
        <span className="text-[#C6FF00]">NPCI UPI INTENT</span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        {/* 1. Google Pay */}
        <button
          type="button"
          onClick={() => handleLaunchUpi('gpay')}
          className="flex items-center justify-center space-x-2 py-3 px-3 rounded-sm bg-[#12141a] hover:bg-[#1a1c24] border border-white/10 hover:border-white/30 text-white text-xs font-medium transition-all group active:scale-98 shadow-sm"
        >
          <GooglePayIcon className="h-5 w-auto shrink-0" />
          <span className="font-mono-editorial text-[11px] font-bold">Google Pay</span>
        </button>

        {/* 2. PhonePe */}
        <button
          type="button"
          onClick={() => handleLaunchUpi('phonepe')}
          className="flex items-center justify-center space-x-2 py-3 px-3 rounded-sm bg-[#12141a] hover:bg-[#1a1c24] border border-white/10 hover:border-purple-500/40 text-white text-xs font-medium transition-all group active:scale-98 shadow-sm"
        >
          <PhonePeIcon className="h-5 w-auto shrink-0 rounded-full" />
          <span className="font-mono-editorial text-[11px] font-bold">PhonePe</span>
        </button>

        {/* 3. Paytm */}
        <button
          type="button"
          onClick={() => handleLaunchUpi('paytm')}
          className="flex items-center justify-center space-x-2 py-3 px-3 rounded-sm bg-[#12141a] hover:bg-[#1a1c24] border border-white/10 hover:border-cyan-400/40 text-white text-xs font-medium transition-all group active:scale-98 shadow-sm"
        >
          <PaytmIcon className="h-4 w-auto shrink-0" />
          <span className="font-mono-editorial text-[11px] font-bold">Paytm</span>
        </button>

        {/* 4. BHIM */}
        <button
          type="button"
          onClick={() => handleLaunchUpi('bhim')}
          className="flex items-center justify-center space-x-2 py-3 px-3 rounded-sm bg-[#12141a] hover:bg-[#1a1c24] border border-white/10 hover:border-emerald-400/40 text-white text-xs font-medium transition-all group active:scale-98 shadow-sm"
        >
          <BhimIcon className="h-4 w-auto shrink-0" />
          <span className="font-mono-editorial text-[11px] font-bold">BHIM UPI</span>
        </button>

        {/* 5. Other UPI Apps */}
        <button
          type="button"
          onClick={() => handleLaunchUpi('other')}
          className="col-span-2 sm:col-span-2 flex items-center justify-center space-x-2.5 py-3 px-3 rounded-sm bg-[#C6FF00]/10 hover:bg-[#C6FF00]/15 border border-[#C6FF00]/40 text-[#C6FF00] text-xs font-semibold transition-all active:scale-98"
        >
          <UpiBrandIcon className="w-5 h-5 shrink-0" />
          <span className="font-mono-editorial text-[11px] tracking-wide font-bold">Cred / Any Bank UPI</span>
        </button>
      </div>

      {appOpenNotice && (
        <motion.div 
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          className="p-3.5 bg-blue-950/50 border border-blue-400/40 rounded-sm text-xs text-blue-200 flex items-start space-x-2.5 mt-2"
        >
          <AlertCircle className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
          <div className="space-y-1.5 leading-relaxed">
            <p>{appOpenNotice}</p>
          </div>
        </motion.div>
      )}

      {/* Reliable Mobile Fallback Instructions (Prevents UPI browser-intent blocks on personal VPAs) */}
      <div className="p-3.5 rounded-sm bg-[#12141a] border border-amber-500/25 text-[11px] text-zinc-300 space-y-2">
        <div className="flex items-center justify-between flex-wrap gap-1">
          <span className="font-mono-editorial text-[10px] font-bold text-amber-300 uppercase tracking-wider flex items-center space-x-1.5">
            <Smartphone className="w-3.5 h-3.5 text-amber-300" />
            <span>IF UPI APP WARNS OR RETURNS WITHOUT PAYING</span>
          </span>
          <span className="font-mono-editorial text-[9px] text-zinc-400">2-SECOND ALTERNATIVE</span>
        </div>
        <p className="font-light leading-relaxed text-zinc-300">
          Some banks/UPI apps block direct browser deep-links on the same phone. If that happens, tap <strong className="text-white">SAVE QR IMAGE</strong> and choose <strong className="text-[#C6FF00]">"Upload from Gallery"</strong> inside GPay / PhonePe / Paytm, or copy the UPI ID / Mobile below and pay manually:
        </p>
        <div className="flex flex-wrap gap-2 pt-0.5">
          <button
            type="button"
            onClick={handleCopyUpi}
            className="px-2.5 py-1.5 rounded-sm bg-white/5 hover:bg-white/10 border border-white/15 text-[10px] font-mono text-[#C6FF00] inline-flex items-center space-x-1.5"
          >
            {copiedUpi ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
            <span>{copiedUpi ? 'COPIED UPI ID' : `COPY UPI: ${upiId}`}</span>
          </button>
          <button
            type="button"
            onClick={handleCopyMobile}
            className="px-2.5 py-1.5 rounded-sm bg-white/5 hover:bg-white/10 border border-white/15 text-[10px] font-mono text-white inline-flex items-center space-x-1.5"
          >
            {copiedMobile ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
            <span>{copiedMobile ? 'COPIED MOBILE' : `COPY NO: ${associatedMobile}`}</span>
          </button>
          <button
            type="button"
            onClick={handleCopyAmount}
            className="px-2.5 py-1.5 rounded-sm bg-white/5 hover:bg-white/10 border border-white/15 text-[10px] font-mono text-zinc-200 inline-flex items-center space-x-1.5"
          >
            {copiedAmount ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
            <span>{copiedAmount ? 'COPIED AMOUNT' : `AMOUNT: ₹${amount}`}</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="bg-[#0b0c10] border border-white/10 rounded-sm p-4 sm:p-6 shadow-2xl space-y-4 sm:space-y-5">
      {/* Official Verified Payee Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 border-b border-white/10 pb-3.5 sm:pb-4">
        <div>
          <div className="flex items-center space-x-2">
            <span className="px-2.5 py-0.5 rounded-sm bg-[#C6FF00]/10 text-[#C6FF00] border border-[#C6FF00]/30 font-mono-editorial text-[10px] font-bold uppercase tracking-wider flex items-center space-x-1.5">
              <ShieldCheck className="w-3 h-3 text-[#C6FF00]" />
              <span>OFFICIAL SKYRA RECIPIENT</span>
            </span>
            <span className="text-white/30 text-xs">•</span>
            <span className="text-[#BFC3C7] text-xs font-mono-editorial">B Sriram</span>
          </div>
          <h4 className="text-white text-lg sm:text-xl font-bold font-editorial mt-1 tracking-tight">
            Dynamic UPI Payment Gateway
          </h4>
          <p className="text-[11px] sm:text-xs text-zinc-400 font-light mt-0.5">
            Encrypted, server-controlled NPCI payment with pre-filled exact token amount.
          </p>
        </div>

        {showModalTrigger && (
          <button
            type="button"
            onClick={() => setIsModalOpen(true)}
            className="px-3.5 py-1.5 rounded-sm bg-white/5 hover:bg-white/10 text-[#C6FF00] border border-[#C6FF00]/40 font-mono-editorial text-xs font-semibold inline-flex items-center space-x-2 transition-all shrink-0 self-start sm:self-auto hover:border-[#C6FF00]"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>EXPAND PAYMENT QR</span>
          </button>
        )}
      </div>

      {/* Main Grid: Details + Dynamic QR Code */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6 items-center">
        {/* Left Column: Official Recipient & Action Details */}
        <div className="space-y-3 sm:space-y-4">
          {/* Recipient Details Card */}
          <div className="bg-[#12141a] border border-white/10 rounded-sm p-4 sm:p-5 space-y-3">
            <div>
              <span className="font-mono-editorial text-[10px] text-[#BFC3C7] uppercase tracking-widest block font-medium">
                OFFICIAL BENEFICIARY NAME
              </span>
              <div className="flex items-center space-x-2 mt-1">
                <strong className="text-white text-lg font-editorial tracking-wide">{upiName}</strong>
                <span className="px-2 py-0.5 rounded-sm text-[10px] bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 font-mono-editorial uppercase">
                  Verified
                </span>
              </div>
              <span className="text-xs text-zinc-400 block mt-0.5 font-light">
                Founder &amp; CEO, SKYRA CREATIONS
              </span>
            </div>

            {/* Associated Mobile Helpline with Quick Copy */}
            <div className="pt-3 border-t border-white/10 text-xs flex items-center justify-between gap-2">
              <div className="flex items-center space-x-2 text-zinc-300">
                <Phone className="w-3.5 h-3.5 text-[#C6FF00] shrink-0" />
                <span className="font-mono-editorial text-[11px]">Mobile / UPI No: +91 {associatedMobile}</span>
              </div>
              <button
                type="button"
                onClick={handleCopyMobile}
                className="px-2.5 py-1 rounded-sm bg-white/10 hover:bg-white/20 text-white font-mono-editorial text-[10px] font-semibold inline-flex items-center space-x-1 transition-colors border border-white/15 shrink-0"
              >
                {copiedMobile ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3 text-zinc-400" />}
                <span>{copiedMobile ? 'COPIED' : 'COPY NO'}</span>
              </button>
            </div>

            {/* UPI ID / VPA with Copy Button */}
            <div className="pt-3 border-t border-white/10">
              <span className="font-mono-editorial text-[10px] text-[#BFC3C7] uppercase tracking-widest block font-medium mb-1.5">
                BENEFICIARY UPI ID / VPA
              </span>
              <div className="flex items-center space-x-2">
                <code className="bg-[#080808] border border-white/15 rounded-sm px-2.5 sm:px-3.5 py-2 text-[#C6FF00] font-mono text-xs sm:text-sm font-bold flex-1 select-all tracking-wide truncate">
                  {upiId}
                </code>
                <button
                  type="button"
                  onClick={handleCopyUpi}
                  className="px-3.5 py-2 rounded-sm bg-white/10 hover:bg-white/20 text-white font-mono-editorial text-xs font-semibold inline-flex items-center space-x-1.5 transition-colors border border-white/15"
                  title="Copy UPI ID"
                >
                  {copiedUpi ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-zinc-400" />}
                  <span>{copiedUpi ? 'COPIED' : 'COPY'}</span>
                </button>
              </div>
            </div>

            {/* Exact Payable Amount */}
            <div className="pt-3 border-t border-white/10 flex items-baseline justify-between">
              <span className="font-mono-editorial text-xs text-[#BFC3C7]">EXACT PAYABLE AMOUNT:</span>
              <span className="text-2xl sm:text-3xl font-black text-[#C6FF00] font-mono tracking-tight">
                ₹{amount.toLocaleString('en-IN')}
              </span>
            </div>
          </div>
        </div>

        {/* Right Column: Fresh Dynamic QR Code + Download PNG */}
        <div className="flex flex-col items-center justify-center bg-[#12141a] border border-white/10 rounded-sm p-6 text-center shadow-inner">
          <div className="font-mono-editorial text-[11px] font-bold text-[#C6FF00] uppercase tracking-widest mb-2 flex items-center space-x-1.5">
            <QrCode className="w-4 h-4" />
            <span>DYNAMIC QR (₹{amount.toLocaleString('en-IN')})</span>
          </div>
          <p className="text-[11px] text-zinc-400 mb-4 font-light">
            Pre-configured with payee <strong className="text-white font-medium">{upiName}</strong> and exact amount.
          </p>

          {/* Dynamic QR Code Render */}
          <div ref={qrContainerRef} className="bg-white p-4 rounded-sm shadow-2xl border-2 border-white/20">
            <QRCodeSVG
              value={upiUri}
              size={180}
              level="H"
              includeMargin={false}
              className="mx-auto"
            />
          </div>

          <button
            type="button"
            onClick={handleDownloadQrPng}
            disabled={downloadingQr}
            className="mt-4 px-4 py-2 rounded-sm bg-[#C6FF00] hover:bg-[#D8FF33] text-black font-mono-editorial text-[11px] font-bold uppercase tracking-wider inline-flex items-center space-x-2 transition-all shadow-md active:scale-98"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{downloadingQr ? 'SAVING QR...' : 'SAVE QR IMAGE (FOR GALLERY SCAN)'}</span>
          </button>

          <div className="mt-3.5 text-[11px] text-zinc-400 space-y-1.5">
            <span className="block text-white font-mono-editorial text-xs font-semibold">SCAN WITH ANY UPI APP</span>
            <div className="flex items-center justify-center space-x-3.5 pt-1">
              <img src={gpayLogo} alt="Google Pay" className="h-4 w-auto object-contain opacity-90 hover:opacity-100 transition-opacity" />
              <img src={phonepeLogo} alt="PhonePe" className="h-4 w-auto object-contain opacity-90 hover:opacity-100 transition-opacity rounded-full" />
              <img src={paytmLogo} alt="Paytm" className="h-3.5 w-auto object-contain opacity-90 hover:opacity-100 transition-opacity" />
              <img src={bhimLogo} alt="BHIM" className="h-3.5 w-auto object-contain opacity-90 hover:opacity-100 transition-opacity" />
            </div>
            <span className="text-zinc-500 font-mono-editorial text-[10px] block">Google Pay • PhonePe • Paytm • BHIM • Cred • Banking Apps</span>
          </div>
        </div>
      </div>

      {/* 5 UPI Payment Buttons */}
      <div className="pt-4 border-t border-white/10">
        {paymentButtons}
      </div>

      {/* Security & Anti-Fraud Notice */}
      <div className="bg-[#12141a]/60 border border-white/10 rounded-sm p-4 text-xs text-zinc-400 flex items-start space-x-3">
        <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
        <div className="space-y-1 font-light leading-relaxed">
          <span className="text-white font-mono-editorial text-[11px] tracking-wider uppercase block font-semibold">
            Official Security &amp; Settlement Notice:
          </span>
          <p className="text-[11px] text-zinc-400">
            Never share your UPI PIN with anyone. SKYRA CREATIONS verifies all payments directly against bank statement settlement logs. After completing payment in your UPI app, enter your <strong className="text-white font-medium">12-digit UPI Transaction ID (UTR)</strong> and upload the <strong className="text-white font-medium">payment screenshot</strong> below.
          </p>
        </div>
      </div>

      {/* Dedicated Payment Modal / Popup */}
      <AnimatePresence>
        {isModalOpen && typeof document !== 'undefined' && createPortal(
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] bg-black/90 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
          >
            <motion.div 
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-[#12141a] border border-white/15 rounded-sm max-w-lg w-full p-4 sm:p-8 shadow-2xl relative max-h-[88vh] overflow-y-auto my-auto"
            >
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="absolute top-4 right-4 sm:top-5 sm:right-5 p-2 bg-white/10 hover:bg-white/20 text-white rounded-sm transition-colors"
                title="Close Popup"
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>

              {/* Modal Header */}
              <div className="text-center mb-4 sm:mb-6 pr-8 sm:pr-0">
                <span className="px-3 py-1 rounded-sm bg-[#C6FF00]/10 text-[#C6FF00] border border-[#C6FF00]/30 font-mono-editorial text-[10px] font-bold uppercase tracking-wider inline-flex items-center space-x-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>SKYRA CREATIONS SECURE GATEWAY</span>
                </span>
                <h3 className="text-xl sm:text-2xl font-bold font-editorial text-white mt-2">
                  Complete Your Payment
                </h3>
                <p className="text-[11px] sm:text-xs text-zinc-400 font-light mt-1">
                  Payable to <strong className="text-white">{upiName}</strong>
                </p>
                <div className="mt-2 text-2xl sm:text-3xl font-black text-[#C6FF00] font-mono">
                  ₹{amount.toLocaleString('en-IN')}
                </div>
              </div>

              {/* Dynamic QR in Modal */}
              <div className="bg-white p-3 sm:p-4 rounded-sm shadow-xl w-fit mx-auto mb-3 border-2 border-white/20">
                <QRCodeSVG
                  value={upiUri}
                  size={165}
                  level="H"
                  includeMargin={false}
                />
              </div>

              <div className="text-center mb-3">
                <button
                  type="button"
                  onClick={handleDownloadQrPng}
                  disabled={downloadingQr}
                  className="px-4 py-2 rounded-sm bg-[#C6FF00] hover:bg-[#D8FF33] text-black font-mono-editorial text-[11px] font-bold uppercase tracking-wider inline-flex items-center space-x-2 transition-all shadow-md"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{downloadingQr ? 'SAVING QR...' : 'SAVE QR IMAGE (UPLOAD IN APP)'}</span>
                </button>
              </div>

              {/* Supported App Strip in Modal */}
              <div className="flex items-center justify-center space-x-3 mb-4 py-1">
                <img src={gpayLogo} alt="Google Pay" className="h-4 w-auto object-contain opacity-85" />
                <img src={phonepeLogo} alt="PhonePe" className="h-4 w-auto object-contain opacity-85 rounded-full" />
                <img src={paytmLogo} alt="Paytm" className="h-3.5 w-auto object-contain opacity-85" />
                <img src={bhimLogo} alt="BHIM" className="h-3 w-auto object-contain opacity-85" />
              </div>

              {/* UPI Buttons in Modal */}
              <div className="mb-6">
                {paymentButtons}
              </div>

              {/* UPI & Amount in Modal */}
              <div className="bg-[#080808] border border-white/10 rounded-sm p-4 text-xs space-y-2.5 mb-5 font-mono">
                <div className="flex justify-between items-center">
                  <span className="text-[#BFC3C7]">Recipient UPI:</span>
                  <div className="flex items-center space-x-2">
                    <span className="text-[#C6FF00] font-bold">{upiId}</span>
                    <button
                      type="button"
                      onClick={handleCopyUpi}
                      className="p-1 rounded-sm bg-white/10 text-white hover:bg-white/20"
                      title="Copy UPI ID"
                    >
                      {copiedUpi ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
                <div className="flex justify-between items-center pt-2 border-t border-white/10">
                  <span className="text-[#BFC3C7]">Beneficiary:</span>
                  <span className="text-white font-bold">{upiName}</span>
                </div>
              </div>

              {/* Next Step Guidance */}
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="w-full py-3.5 bg-[#C6FF00] hover:bg-[#D8FF33] text-black font-mono-editorial font-bold text-xs uppercase tracking-wider rounded-sm transition-all shadow-lg active:scale-98"
                >
                  I HAVE COMPLETED PAYMENT → PROCEED
                </button>
                <p className="text-[11px] text-zinc-500 font-light mt-2">
                  Clicking closes popup so you can enter the 12-digit UTR and attach your screenshot.
                </p>
              </div>
            </motion.div>
          </motion.div>,
          document.body
        )}
      </AnimatePresence>
    </div>
  );
}
