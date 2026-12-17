const ThermalPrinter = {
  device: null,
  characteristic: null,

  async connect() {
    if (!navigator.bluetooth) {
      throw new Error('Browser tidak mendukung Web Bluetooth. Gunakan Chrome Android atau aktifkan mode RawBT.');
    }
    this.device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: ['000018f0-0000-1000-8000-00805f9b34fb', 'e7810a71-73ae-499d-8c15-faa9aef0c3f2']
    });
    const server = await this.device.gatt.connect();
    const services = await server.getPrimaryServices();
    for (const svc of services) {
      const chars = await svc.getCharacteristics();
      const writable = chars.find(c => c.properties.write || c.properties.writeWithoutResponse);
      if (writable) {
        this.characteristic = writable;
        return this.device.name || 'Printer Thermal';
      }
    }
    throw new Error('Characteristic tulis tidak ditemukan pada printer.');
  },

  formatRp(n) {
    return Number(n || 0).toLocaleString('id-ID');
  },

  padLine(left, right, width = 32) {
    const l = String(left);
    const r = String(right);
    const space = Math.max(1, width - l.length - r.length);
    return l.substring(0, width - r.length - 1) + ' '.repeat(space) + r;
  },

  buildEscPos(trx, cabang) {
    const ESC = '\x1B';
    const GS = '\x1D';
    const INIT = ESC + '@';
    const CENTER = ESC + 'a\x01';
    const LEFT = ESC + 'a\x00';
    const BOLD_ON = ESC + 'E\x01';
    const BOLD_OFF = ESC + 'E\x00';
    const LINE = '--------------------------------\n';

    let text = INIT + CENTER + BOLD_ON;
    text += (cabang?.nama_cabang || 'PETSHOP SERBA MURAH') + '\n';
    text += BOLD_OFF;
    if (cabang?.alamat) text += cabang.alamat + '\n';
    if (cabang?.no_wa) text += 'WA: ' + cabang.no_wa + '\n';
    text += LEFT + LINE;
    text += `No  : ${trx.no_invoice}\n`;
    text += `Tgl : ${trx.tanggal} ${trx.waktu}\n`;
    text += `Ksr : ${trx.kasir}\n`;
    text += LINE;

    trx.items.forEach(it => {
      text += `${it.nama_produk}\n`;
      text += this.padLine(`${it.qty} x ${this.formatRp(it.harga_satuan)}`, this.formatRp(it.subtotal_item)) + '\n';
    });

    text += LINE;
    text += this.padLine('Subtotal', this.formatRp(trx.subtotal)) + '\n';
    if (trx.diskon_nominal > 0) {
      text += this.padLine('Diskon', '-' + this.formatRp(trx.diskon_nominal)) + '\n';
    }
    text += BOLD_ON + this.padLine('TOTAL', 'Rp ' + this.formatRp(trx.grand_total)) + '\n' + BOLD_OFF;
    text += this.padLine(`Bayar (${trx.metode_bayar})`, this.formatRp(trx.bayar)) + '\n';
    text += this.padLine('Kembali', this.formatRp(trx.kembalian)) + '\n';
    text += LINE + CENTER;
    text += (cabang?.footer_struk || 'Terima kasih sudah berbelanja') + '\n\n\n\n';
    return text;
  },

  async print(trx, cabang) {
    const rawText = this.buildEscPos(trx, cabang);

    // Opsi 1: Cetak langsung via Web Bluetooth jika terkoneksi
    if (this.characteristic) {
      const encoder = new TextEncoder();
      const data = encoder.encode(rawText);
      const chunkSize = 100; // aman untuk MTU BLE Android
      for (let i = 0; i < data.length; i += chunkSize) {
        const chunk = data.slice(i, i + chunkSize);
        await this.characteristic.writeValue(chunk);
      }
      return 'BLE';
    }

    // Opsi 2: Fallback Android RawBT (untuk printer Bluetooth Classic 58mm)
    const base64 = btoa(unescape(encodeURIComponent(rawText)));
    window.location.href = `rawbt:base64,${base64}`;
    return 'RAWBT';
  }
};