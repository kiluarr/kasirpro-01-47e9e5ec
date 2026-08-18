// Web Bluetooth ESC/POS thermal printer helper (58mm / 80mm).
// Works on Chrome/Edge Android & desktop. iOS Safari does not support Web Bluetooth.

const PRINTER_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb', // common Chinese thermal printers
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // ISSC / BLE-SPP
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
];

let cachedDevice: any = null;
let cachedChar: any = null;

export const isBluetoothPrintSupported = () =>
  typeof navigator !== 'undefined' && !!(navigator as any).bluetooth;

async function findWritableCharacteristic(server: any) {
  const services = await server.getPrimaryServices();
  for (const service of services) {
    let chars: any[] = [];
    try {
      chars = await service.getCharacteristics();
    } catch {
      continue;
    }
    for (const c of chars) {
      if (c.properties?.write || c.properties?.writeWithoutResponse) return c;
    }
  }
  throw new Error('Printer tidak memiliki jalur tulis (characteristic) yang cocok.');
}

export async function connectPrinter(): Promise<string> {
  if (!isBluetoothPrintSupported()) {
    throw new Error(
      'Browser ini tidak mendukung Bluetooth langsung. Gunakan Chrome di Android, atau pakai tombol "Salin Struk Teks" lalu tempel di aplikasi printer.'
    );
  }

  const device = await (navigator as any).bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: PRINTER_SERVICES,
  });

  device.addEventListener('gattserverdisconnected', () => {
    cachedChar = null;
  });

  const server = await device.gatt.connect();
  cachedChar = await findWritableCharacteristic(server);
  cachedDevice = device;
  return device.name || 'Printer Bluetooth';
}

async function ensureConnected() {
  if (cachedChar && cachedDevice?.gatt?.connected) return cachedChar;
  if (cachedDevice) {
    const server = await cachedDevice.gatt.connect();
    cachedChar = await findWritableCharacteristic(server);
    return cachedChar;
  }
  await connectPrinter();
  return cachedChar;
}

export function getConnectedPrinterName(): string | null {
  return cachedDevice?.gatt?.connected ? cachedDevice.name || 'Printer Bluetooth' : null;
}

export function disconnectPrinter() {
  try {
    cachedDevice?.gatt?.disconnect();
  } catch {
    /* ignore */
  }
  cachedChar = null;
}

function encodeReceipt(text: string): Uint8Array {
  const enc = new TextEncoder();
  const init = new Uint8Array([0x1b, 0x40]); // ESC @ reset
  const body = enc.encode(text.replace(/\r?\n/g, '\n'));
  const feedCut = new Uint8Array([0x0a, 0x0a, 0x0a, 0x0a, 0x1d, 0x56, 0x42, 0x00]); // feed + partial cut
  const out = new Uint8Array(init.length + body.length + feedCut.length);
  out.set(init, 0);
  out.set(body, init.length);
  out.set(feedCut, init.length + body.length);
  return out;
}

export async function printReceiptText(text: string): Promise<void> {
  const char = await ensureConnected();
  const data = encodeReceipt(text);
  const chunkSize = 180;
  for (let i = 0; i < data.length; i += chunkSize) {
    const chunk = data.slice(i, i + chunkSize);
    if (char.properties?.writeWithoutResponse && char.writeValueWithoutResponse) {
      await char.writeValueWithoutResponse(chunk);
    } else {
      await char.writeValue(chunk);
    }
    await new Promise((r) => setTimeout(r, 25));
  }
}
