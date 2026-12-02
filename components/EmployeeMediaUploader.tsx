'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase/client';
import { saveEmployeeMediaAction } from '@/lib/actions';
import { ActionError } from '@/lib/errors';

const MAX_DIMENSION = 1400;

/** ضغط الصورة في المتصفح قبل الرفع (توفير مساحة ووقت) */
async function compress(file: File): Promise<Blob> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('فشل قراءة الصورة'));
    reader.readAsDataURL(file);
  });

  const img = document.createElement('img');
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('صورة غير صالحة'));
    img.src = dataUrl;
  });

  const scale = Math.min(1, MAX_DIMENSION / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return file;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((resolve) =>
    canvas.toBlob((blob) => resolve(blob ?? file), 'image/jpeg', 0.82)
  );
}

export function EmployeeMediaUploader({
  employeeId,
  kind,
  hasFile,
  label,
}: {
  employeeId: string;
  kind: 'id_card_url' | 'photo_url';
  hasFile: boolean;
  label: string;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleFile(file: File) {
    setError('');
    setBusy(true);
    try {
      const blob = await compress(file);
      const path = `${employeeId}/${kind === 'id_card_url' ? 'id-card' : 'photo'}-${Date.now()}.jpg`;
      const { error: uploadError } = await supabase.storage
        .from('hr')
        .upload(path, blob, { contentType: 'image/jpeg', upsert: true });
      if (uploadError) throw new Error(uploadError.message);

      await saveEmployeeMediaAction({ id: employeeId, [kind]: path });
      startTransition(() => router.refresh());
    } catch (e) {
      setError(e instanceof ActionError ? e.message : (e as Error).message || 'فشل رفع الصورة');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleFile(file);
          e.target.value = '';
        }}
      />
      <button
        type="button"
        className="btn-secondary !py-1.5 text-xs"
        onClick={() => inputRef.current?.click()}
        disabled={busy || pending}
      >
        {busy || pending ? 'جاري الرفع…' : hasFile ? `تغيير ${label}` : `رفع ${label}`}
      </button>
      {error && <p className="text-[11px] font-semibold text-red-600">{error}</p>}
    </div>
  );
}
