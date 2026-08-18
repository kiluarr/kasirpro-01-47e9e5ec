import { useRef, useState } from 'react';
import { X, Printer, Download, Share2, FileSpreadsheet, Copy, MessageCircle } from 'lucide-react';
import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';
import { Bluetooth } from 'lucide-react';
import { Transaction, StoreSettings } from '../types';
import {
  isBluetoothPrintSupported,
  connectPrinter,
  printReceiptText,
  getConnectedPrinterName,
} from '../lib/bluetooth-printer';

interface StrukModalProps {
  transaction: Transaction;
  settings: StoreSettings;
  onClose: () => void;
}

export default function StrukModal({ transaction, settings, onClose }: StrukModalProps) {
  const receiptRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(false);
  const [generatedImg, setGeneratedImg] = useState<string | null>(null);
  const [btPrinting, setBtPrinting] = useState(false);
  const [btPrinterName, setBtPrinterName] = useState<string | null>(null);

  // Formatting currency
  const formatNum = (num: number) => {
    return new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(num).replace('Rp', settings.currency);
  };

  // Generate a mock but realistic-looking QR Code grid deterministically from Invoice Number
  const renderDeterministicQR = (text: string) => {
    // A simple 15x15 offline QR matrix pattern
    const size = 15;
    const grid = [];
    let hash = 0;
    for (let i = 0; i < text.length; i++) {
      hash = text.charCodeAt(i) + ((hash << 5) - hash);
    }

    for (let r = 0; r < size; r++) {
      const row = [];
      for (let c = 0; c < size; c++) {
        // Draw standard QR finder patterns in corners (7x7-ish)
        const isFinderTopLeft = r < 5 && c < 5;
        const isFinderTopRight = r < 5 && c >= size - 5;
        const isFinderBottomLeft = r >= size - 5 && c < 5;

        if (isFinderTopLeft || isFinderTopRight || isFinderBottomLeft) {
          // Inner/outer ring for finder pattern
          const innerR = r === 0 || r === 4 || c === 0 || c === 4 || (r === 2 && c === 2);
          const innerR_TR = r === 0 || r === 4 || c === size - 1 || c === size - 5 || (r === 2 && c === size - 3);
          const innerR_BL = r === size - 1 || r === size - 5 || c === 0 || c === 4 || (r === size - 3 && c === 2);
          
          if (isFinderTopLeft) row.push(innerR || (r >= 1 && r <= 3 && c >= 1 && c <= 3 && !(r === 2 && c === 2) === false));
          else if (isFinderTopRight) row.push(innerR_TR || (r >= 1 && r <= 3 && c >= size - 4 && c <= size - 2 && !(r === 2 && c === size - 3) === false));
          else row.push(innerR_BL || (r >= size - 4 && r <= size - 2 && c >= 1 && c <= 3 && !(r === size - 3 && c === 2) === false));
        } else {
          // Pseudorandom noise based on invoice text hash
          const bitIndex = r * size + c;
          const val = ((hash >> (bitIndex % 32)) & 1) === 1;
          row.push(val);
        }
      }
      grid.push(row);
    }

    return (
      <svg viewBox={`0 0 ${size} ${size}`} className="w-24 h-24 mx-auto border p-1 bg-white">
        {grid.map((row, rIdx) =>
          row.map((active, cIdx) => (
            <rect
              key={`${rIdx}-${cIdx}`}
              x={cIdx}
              y={rIdx}
              width="1.05"
              height="1.05"
              fill={active ? '#000000' : '#FFFFFF'}
            />
          ))
        )}
      </svg>
    );
  };

  const handlePrint = () => {
    const printContent = receiptRef.current?.innerHTML;
    if (!printContent) return;

    // Create a hidden iframe
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const iframeDoc = iframe.contentWindow?.document || iframe.contentDocument;
    if (!iframeDoc) {
      alert('Sistem cetak tidak didukung pada perangkat ini.');
      return;
    }

    iframeDoc.open();
    iframeDoc.write(`
      <html>
        <head>
          <title>Cetak Struk - ${transaction.invoiceNumber}</title>
          <style>
            body {
              font-family: 'Courier New', Courier, monospace;
              width: 80mm;
              margin: 0;
              padding: 10px;
              color: #000;
              font-size: 12px;
              background: #fff;
            }
            .text-center { text-align: center; }
            .text-right { text-align: right; }
            .font-bold { font-weight: bold; }
            .divider { border-top: 1px dashed #000; margin: 8px 0; }
            .flex { display: flex; justify-content: space-between; }
            .item-row { margin-bottom: 4px; }
            svg { display: block; margin: 10px auto; max-width: 100px; }
          </style>
        </head>
        <body>
          ${printContent}
        </body>
      </html>
    `);
    iframeDoc.close();

    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch (err) {
        console.error('Print failed:', err);
        alert('Gagal meluncurkan print spooler.');
      } finally {
        setTimeout(() => {
          document.body.removeChild(iframe);
        }, 1000);
      }
    }, 500);
  };

  const withSafeStyles = async <T,>(fn: () => Promise<T>): Promise<T> => {
    const styleElements = Array.from(document.querySelectorAll('style'));
    const linkElements = Array.from(document.querySelectorAll('link[rel="stylesheet"]')) as HTMLLinkElement[];
    
    const restoredStyles: { element: HTMLStyleElement | HTMLLinkElement; originalDisabled: boolean }[] = [];
    const tempStyles: HTMLStyleElement[] = [];

    try {
      // 1. Process inline <style> tags
      for (const styleEl of styleElements) {
        if (styleEl.innerHTML.includes('oklch') || styleEl.innerHTML.includes('color-mix')) {
          restoredStyles.push({ element: styleEl, originalDisabled: styleEl.disabled });
          
          const cleanCss = styleEl.innerHTML
            .replace(/oklch\([^)]+\)/g, (match) => {
              if (match.includes('/') || match.includes('0.')) return 'rgba(100, 116, 139, 0.5)';
              return 'rgb(100, 116, 139)';
            })
            .replace(/color-mix\([^)]+\)/g, 'rgb(100, 116, 139)');
          
          const tempStyleEl = document.createElement('style');
          tempStyleEl.innerHTML = cleanCss;
          document.head.appendChild(tempStyleEl);
          tempStyles.push(tempStyleEl);

          styleEl.disabled = true;
        }
      }

      // 2. Process external <link> stylesheets
      for (const linkEl of linkElements) {
        try {
          const sheet = linkEl.sheet;
          if (sheet) {
            let hasOklch = false;
            let cssText = '';
            
            for (let i = 0; i < sheet.cssRules.length; i++) {
              const ruleText = sheet.cssRules[i].cssText;
              cssText += ruleText + '\n';
              if (ruleText.includes('oklch') || ruleText.includes('color-mix')) {
                hasOklch = true;
              }
            }

            if (hasOklch) {
              restoredStyles.push({ element: linkEl, originalDisabled: linkEl.disabled });
              
              const cleanCss = cssText
                .replace(/oklch\([^)]+\)/g, (match) => {
                  if (match.includes('/') || match.includes('0.')) return 'rgba(100, 116, 139, 0.5)';
                  return 'rgb(100, 116, 139)';
                })
                .replace(/color-mix\([^)]+\)/g, 'rgb(100, 116, 139)');
              
              const tempStyleEl = document.createElement('style');
              tempStyleEl.innerHTML = cleanCss;
              document.head.appendChild(tempStyleEl);
              tempStyles.push(tempStyleEl);

              linkEl.disabled = true;
            }
          }
        } catch (err) {
          // Ignore cross-origin error safely
        }
      }

      return await fn();
    } finally {
      // Restore original disabled states
      for (const item of restoredStyles) {
        item.element.disabled = item.originalDisabled;
      }
      // Remove temporary sanitized stylesheets
      for (const tempEl of tempStyles) {
        tempEl.remove();
      }
    }
  };

  const handleDownloadPNG = async () => {
    if (!receiptRef.current) return;
    setLoading(true);
    try {
      const canvas = await withSafeStyles(() => 
        html2canvas(receiptRef.current!, {
          backgroundColor: '#FFFFFF',
          scale: 2,
          logging: false,
        })
      );
      const dataUrl = canvas.toDataURL('image/png');
      
      // Standard programmatic download
      const link = document.createElement('a');
      link.download = `Struk-${transaction.invoiceNumber}.png`;
      link.href = dataUrl;
      link.click();
      
      // Save data URL in state so the user can see/save it manually
      setGeneratedImg(dataUrl);
    } catch (err) {
      console.error('Error downloading image', err);
      alert('Gagal membuat gambar struk. Gunakan tombol "Cetak Struk" sebagai alternatif.');
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadPDF = async () => {
    if (!receiptRef.current) return;
    setLoading(true);
    try {
      const canvas = await withSafeStyles(() => 
        html2canvas(receiptRef.current!, {
          backgroundColor: '#FFFFFF',
          scale: 2,
          logging: false,
        })
      );
      const imgData = canvas.toDataURL('image/png');
      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: [80, 150], // custom thermal width 80mm, tall enough
      });
      
      const width = pdf.internal.pageSize.getWidth();
      const height = (canvas.height * width) / canvas.width;
      
      pdf.addImage(imgData, 'PNG', 0, 0, width, height);
      pdf.save(`Struk-${transaction.invoiceNumber}.pdf`);
      
      // Show the generated image for long-press save option, since PDF save is blocked in some WebViews
      setGeneratedImg(imgData);
    } catch (err) {
      console.error('Error downloading PDF', err);
      // Fallback print
      handlePrint();
    } finally {
      setLoading(false);
    }
  };

  const handleShare = async () => {
    if (!receiptRef.current) return;
    try {
      const canvas = await withSafeStyles(() => 
        html2canvas(receiptRef.current!, {
          backgroundColor: '#FFFFFF',
          scale: 2,
        })
      );
      canvas.toBlob(async (blob) => {
        if (!blob) return;
        const file = new File([blob], `Struk-${transaction.invoiceNumber}.png`, { type: 'image/png' });
        
        if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: `Struk Belanja ${settings.storeName}`,
            text: `Terima kasih telah berbelanja di ${settings.storeName}! Berikut struk transaksi Anda.`,
          });
        } else {
          // Fallback copying invoice info
          const textToCopy = `*${settings.storeName}*\n${settings.address}\n\n${transaction.queueNumber != null ? `Antrian: ${String(transaction.queueNumber).padStart(3, '0')}\n` : ''}No: ${transaction.invoiceNumber}\nKasir: ${transaction.cashierName}\nTgl: ${new Date(transaction.date).toLocaleString('id-ID')}\n\nTotal: ${formatNum(transaction.total)}\nMetode: ${transaction.paymentMethod}\n\nTerima kasih!`;
          await navigator.clipboard.writeText(textToCopy);
          alert('Detail struk telah disalin ke papan klip karena browser tidak mendukung pembagian langsung.');
        }
      });
    } catch (err) {
      console.error('Error sharing', err);
    }
  };

  const getReceiptText = () => {
    const divider = '--------------------------------';
    const storeName = settings.storeName.toUpperCase();
    const itemsText = transaction.items.map(item => {
      const qtyp = `${item.quantity}x ${formatNum(item.sellingPrice)}`;
      const totalStr = formatNum(item.total);
      const spacingCount = Math.max(1, 32 - qtyp.length - totalStr.length);
      const spacing = ' '.repeat(spacingCount);
      return `*${item.name}*\n${qtyp}${spacing}${totalStr}`;
    }).join('\n');

    const subtotalStr = formatNum(transaction.subtotal);
    const totalStr = formatNum(transaction.total);
    const payStr = formatNum(transaction.paymentAmount);
    const changeStr = formatNum(transaction.changeAmount);

    return `*${storeName}*
${settings.address}
${settings.phone ? `WA: ${settings.phone}` : ''}
${divider}
${transaction.queueNumber != null ? `Antrian: ${String(transaction.queueNumber).padStart(3, '0')}\n` : ''}No: ${transaction.invoiceNumber}
Tgl: ${formattedDate} ${formattedTime}
Kasir: ${transaction.cashierName}
Metode: ${transaction.paymentMethod}
${divider}
${itemsText}
${divider}
Subtotal: ${subtotalStr}
${transaction.discount > 0 ? `Diskon: -${formatNum(transaction.discount)}\n` : ''}${transaction.tax > 0 ? `PPN (${settings.taxPercent ?? 10}%): ${formatNum(transaction.tax)}\n` : ''}*TOTAL: ${totalStr}*
Bayar (${transaction.paymentMethod}): ${payStr}
Kembalian: ${changeStr}
${divider}
${settings.receiptFooter || 'Terima Kasih!'}`;
  };

  const handleShareWhatsApp = () => {
    const text = getReceiptText();
    const encodedText = encodeURIComponent(text);
    const waUrl = `https://api.whatsapp.com/send?text=${encodedText}`;
    window.open(waUrl, '_blank');
  };

  const handleCopyTextReceipt = async () => {
    const text = getReceiptText();
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      alert('Struk teks berhasil disalin ke papan klip! Anda dapat langsung menempelkannya (paste) di WhatsApp atau aplikasi printer bluetooth.');
    } catch (err) {
      console.error(err);
      alert('Gagal menyalin otomatis. Silakan screenshot atau foto layar ini.');
    }
  };

  const handleBluetoothPrint = async () => {
    if (!isBluetoothPrintSupported()) {
      alert(
        'Browser ini tidak mendukung koneksi Bluetooth langsung.\n\nGunakan Chrome di Android, atau tekan "Salin Struk Teks" lalu tempel di aplikasi printer Bluetooth Anda.'
      );
      return;
    }
    setBtPrinting(true);
    try {
      if (!getConnectedPrinterName()) {
        const name = await connectPrinter();
        setBtPrinterName(name);
      }
      // ESC/POS printers expect plain ASCII text (no markdown asterisks)
      await printReceiptText(getReceiptText().replace(/\*/g, ''));
      setBtPrinterName(getConnectedPrinterName());
    } catch (err: any) {
      console.error(err);
      if (err?.name !== 'NotFoundError') {
        alert(`Gagal mencetak: ${err?.message || 'Periksa printer Bluetooth Anda dan coba lagi.'}`);
      }
    } finally {
      setBtPrinting(false);
    }
  };



  const formattedDate = new Date(transaction.date).toLocaleDateString('id-ID', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const formattedTime = new Date(transaction.date).toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fade-in">
      <div className="bg-slate-900 border border-emerald-800/40 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col h-[90vh]">
        {/* Header Modal */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-emerald-950/50 bg-emerald-950/20">
          <h3 className="font-semibold text-emerald-400">Bukti Transaksi</h3>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Area */}
        <div className="flex-1 overflow-y-auto p-6 bg-slate-950/30 flex justify-center items-start">
          {/* Printable Receipt Frame */}
          <div
            ref={receiptRef}
            className="w-full max-w-[300px] bg-white p-5 rounded shadow-lg font-mono text-[11px] leading-relaxed select-none text-black"
            style={{ fontFamily: "'Courier New', Courier, monospace", color: '#000000' }}
          >
            <div className="text-center" style={{ color: '#000000' }}>
              {settings.logoUrl ? (
                <img
                  src={settings.logoUrl}
                  alt="Logo"
                  referrerPolicy="no-referrer"
                  className="w-12 h-12 mx-auto mb-2 object-contain"
                />
              ) : (
                <div className="w-10 h-10 mx-auto mb-2 rounded flex items-center justify-center font-bold text-base" style={{ backgroundColor: '#0f172a', color: '#ffffff' }}>
                  KP
                </div>
              )}
              <h2 className="text-sm font-bold tracking-tight uppercase" style={{ color: '#000000' }}>{settings.storeName}</h2>
              <p className="text-[9px] mt-0.5" style={{ color: '#4b5563' }}>{settings.address}</p>
              {settings.phone && <p className="text-[9px]" style={{ color: '#4b5563' }}>WA: {settings.phone}</p>}
            </div>

            <div className="border-t border-dashed my-3" style={{ borderColor: '#9ca3af' }}></div>

            {transaction.queueNumber != null && (
              <div className="text-center mb-3">
                <p className="text-[9px] tracking-widest" style={{ color: '#4b5563' }}>NOMOR ANTRIAN</p>
                <p className="text-3xl font-black leading-none" style={{ color: '#000000' }}>
                  {String(transaction.queueNumber).padStart(3, '0')}
                </p>
              </div>
            )}

            <div className="space-y-0.5" style={{ color: '#374151' }}>
              <div className="flex justify-between">
                <span>Tanggal:</span>
                <span>{formattedDate} {formattedTime}</span>
              </div>
              <div className="flex justify-between">
                <span>No. Transaksi:</span>
                <span className="font-bold" style={{ color: '#000000' }}>{transaction.invoiceNumber}</span>
              </div>
              <div className="flex justify-between">
                <span>Kasir:</span>
                <span>{transaction.cashierName}</span>
              </div>
              <div className="flex justify-between">
                <span>Pembayaran:</span>
                <span className="font-bold" style={{ color: '#000000' }}>{transaction.paymentMethod}</span>
              </div>
              {transaction.paymentRecipient && (
                <div className="text-[9px] pl-2 border-l my-1 leading-normal text-right" style={{ borderColor: '#d1d5db', color: '#6b7280' }}>
                  <span>Penerima: {transaction.paymentRecipient.providerName}</span>
                  <br />
                  <span>No. Rek: {transaction.paymentRecipient.accountNumber}</span>
                  <br />
                  <span>a.n. {transaction.paymentRecipient.accountName}</span>
                </div>
              )}
            </div>

            <div className="border-t border-dashed my-3" style={{ borderColor: '#9ca3af' }}></div>

            {/* Items */}
            <div className="space-y-2">
              {transaction.items.map((item, idx) => (
                <div key={idx} className="space-y-0.5">
                  <div className="font-semibold text-left" style={{ color: '#000000' }}>{item.name}</div>
                  <div className="flex justify-between" style={{ color: '#4b5563' }}>
                    <span>
                      {item.quantity} x {formatNum(item.sellingPrice)}
                    </span>
                    <span className="font-bold" style={{ color: '#000000' }}>{formatNum(item.total)}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="border-t border-dashed my-3" style={{ borderColor: '#9ca3af' }}></div>

            {/* Summary */}
            <div className="space-y-1" style={{ color: '#1f2937' }}>
              <div className="flex justify-between">
                <span>Subtotal:</span>
                <span>{formatNum(transaction.subtotal)}</span>
              </div>
              {transaction.discount > 0 && (
                <div className="flex justify-between" style={{ color: '#dc2626' }}>
                  <span>Diskon:</span>
                  <span>-{formatNum(transaction.discount)}</span>
                </div>
              )}
              {transaction.tax > 0 && (
                <div className="flex justify-between">
                  <span>PPN ({settings.taxPercent ?? 10}%):</span>
                  <span>{formatNum(transaction.tax)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold border-t pt-1 mt-1" style={{ borderColor: '#e5e7eb', color: '#000000' }}>
                <span>TOTAL:</span>
                <span>{formatNum(transaction.total)}</span>
              </div>
              <div className="flex justify-between pt-1">
                <span>Bayar ({transaction.paymentMethod}):</span>
                <span>{formatNum(transaction.paymentAmount)}</span>
              </div>
              <div className="flex justify-between">
                <span>Kembalian:</span>
                <span className="font-bold" style={{ color: '#000000' }}>{formatNum(transaction.changeAmount)}</span>
              </div>
            </div>

            <div className="border-t border-dashed my-3" style={{ borderColor: '#9ca3af' }}></div>

            <p className="text-center text-[9px] italic mt-3 whitespace-pre-line px-2" style={{ color: '#6b7280' }}>
              {settings.receiptFooter}
            </p>
          </div>
        </div>

        {/* Action Buttons Footer */}
        <div className="p-4 border-t border-emerald-950/60 bg-slate-900 flex flex-col gap-2.5">
          {/* Main Action: Send to WhatsApp */}
          <button
            onClick={handleShareWhatsApp}
            className="w-full flex items-center justify-center gap-2 py-3 bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white rounded-xl font-black transition-colors cursor-pointer text-sm shadow-lg shadow-emerald-950/50"
          >
            <MessageCircle className="w-5 h-5 text-emerald-100 fill-emerald-100/10" />
            Kirim Struk ke WhatsApp
          </button>

          {/* Bluetooth thermal printer */}
          <button
            onClick={handleBluetoothPrint}
            disabled={btPrinting}
            className="w-full flex items-center justify-center gap-2 py-2.5 bg-sky-600 hover:bg-sky-500 active:bg-sky-700 text-white rounded-xl font-bold transition-colors cursor-pointer text-xs shadow-lg shadow-sky-950/40 disabled:opacity-60"
          >
            <Bluetooth className="w-4 h-4" />
            {btPrinting
              ? 'Menghubungkan / Mencetak...'
              : btPrinterName
                ? `Cetak ke ${btPrinterName}`
                : 'Cetak ke Printer Bluetooth'}
          </button>

          {/* Secondary Action: Copy Text for Bluetooth Printers */}
          <button
            onClick={handleCopyTextReceipt}
            className="w-full flex items-center justify-center gap-2 py-2.5 bg-slate-800 hover:bg-slate-700 active:bg-slate-900 text-slate-200 rounded-xl font-bold transition-colors cursor-pointer text-xs border border-slate-700"
          >
            <Copy className="w-4 h-4 text-emerald-400" />
            Salin Struk Teks (Bluetooth / Cetak)
          </button>

          {/* Fallback & System Actions */}
          <button
            onClick={handleDownloadPNG}
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl font-bold transition-colors cursor-pointer text-xs border border-slate-700 disabled:opacity-50"
          >
            <Download className="w-4 h-4 text-emerald-400" />
            Download Gambar Struk (PNG)
          </button>

          <button
            onClick={onClose}
            className="w-full mt-1 py-2 text-center text-slate-400 hover:text-white text-xs font-semibold hover:underline"
          >
            Tutup Lembar Struk
          </button>
        </div>
      </div>

      {/* Fallback Dialog for WebView Image/PDF Saving */}
      {generatedImg && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/90 backdrop-blur-md animate-fade-in text-white">
          <div className="bg-slate-900 border border-emerald-900/40 rounded-2xl w-full max-w-sm p-5 space-y-4 shadow-2xl relative">
            <button 
              onClick={() => setGeneratedImg(null)}
              className="absolute top-3 right-3 p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="text-center space-y-1">
              <h4 className="text-sm font-bold text-emerald-400">Unduh / Simpan Struk Belanja</h4>
              <p className="text-[10px] text-slate-300 leading-relaxed px-2">
                Jika unduhan otomatis tidak berjalan di HP Anda, silakan <span className="text-emerald-300 font-bold underline">TEKAN LAMA (Sentuh & Tahan)</span> pada gambar struk di bawah ini, lalu pilih <span className="text-emerald-300 font-bold">"Simpan Gambar"</span> atau <span className="text-emerald-300 font-bold">"Bagikan Gambar"</span>.
              </p>
            </div>

            <div className="bg-white p-3 rounded-lg flex justify-center max-h-[50vh] overflow-y-auto">
              <img 
                src={generatedImg} 
                alt="Generated Receipt" 
                className="max-w-full h-auto object-contain rounded border border-slate-200"
                referrerPolicy="no-referrer"
              />
            </div>

            <div className="flex gap-2">
              <button
                onClick={() => setGeneratedImg(null)}
                className="w-full py-2 bg-emerald-600 hover:bg-emerald-500 rounded-lg text-xs font-bold text-white cursor-pointer"
              >
                Selesai / Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
