import { Html5Qrcode } from 'html5-qrcode';
import type { QRCodeData } from './graph/types';

function isQRCodeData(value: unknown): value is QRCodeData {
  return typeof value === 'object'
    && value !== null
    && 'node' in value
    && typeof value.node === 'string'
    && value.node !== '';
}

export class QrScanner {
  private scanner: Html5Qrcode | null = null;
  private stopping?: Promise<void>;

  constructor(private readonly elementId: string) {}

  async start(onScan: (data: QRCodeData) => void) {
    await this.stop();
    const scanner = new Html5Qrcode(this.elementId);
    await scanner.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: { width: 250, height: 250 }, aspectRatio: 1.0 },
      decodedText => {
        let data: unknown;
        try {
          data = JSON.parse(decodedText);
        } catch { return; }
        if (isQRCodeData(data)) onScan(data);
      },
      () => {},
    );
    this.scanner = scanner;
  }

  async stop() {
    if (this.stopping) return this.stopping;
    const scanner = this.scanner;
    if (!scanner) return;
    this.stopping = scanner.stop().then(() => {
      this.scanner = null;
      scanner.clear();
    }).finally(() => { this.stopping = undefined; });
    return this.stopping;
  }
}
