import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export function QrCodeImage({ value, size = 180 }: { value: string; size?: number }) {
  const [dataUrl, setDataUrl] = useState('');
  useEffect(() => {
    QRCode.toDataURL(value, {
      width: size,
      margin: 1,
      color: { dark: '#1A1408', light: '#F7F2E7' },
    }).then(setDataUrl).catch(() => setDataUrl(''));
  }, [value, size]);
  if (!dataUrl) return <div className="flex items-center justify-center rounded-lg bg-white/70" style={{ width: size, height: size }} />;
  return <img src={dataUrl} alt="二维码" className="rounded-lg border bg-white p-2" width={size} height={size} />;
}
