const STORAGE_KEY = 'kasirpro_queue_counter';

/**
 * Nomor antrian harian: reset otomatis setiap ganti tanggal.
 * Disimpan di localStorage agar tetap jalan saat offline.
 */
export function nextQueueNumber(now: Date = new Date()): number {
  const dayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as { day?: string; value?: number }) : null;
    const next = parsed && parsed.day === dayKey ? Number(parsed.value ?? 0) + 1 : 1;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ day: dayKey, value: next }));
    return next;
  } catch {
    return 1;
  }
}
