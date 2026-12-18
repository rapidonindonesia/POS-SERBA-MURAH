const GAS_API_URL = 'https://script.google.com/macros/s/AKfycbwyW3s372kZss2xeq1zDnzHVRvSYmSv6Qs0NQWt-2HRoWbPhwXnmD3zlx0yDNR5Ujvh/exec';

const KATEGORI_LIST = [
  'Pakan Kucing',
  'Pasir Kucing',
  'Aksesoris',
  'Obat-obatan',
  'Pakan Anjing',
  'Lainnya'
];

const App = {
  state: {
    token: null,
    user: null,
    cabang: null,
    produk: [],
    konversi: [],
    cart: [],
    activeShift: null,
    metodeBayar: 'TUNAI',
    riwayatList: [],
    selectedTrx: null
  },

  // --- HELPER KEY PER CABANG & WAKTU LOKAL ---
  getScopeKey() {
    return this.state.user ? this.state.user.kode_cabang : 'DEFAULT';
  },

  getLocalDate(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  },

  getLocalTime(d = new Date()) {
    const h = String(d.getHours()).padStart(2, '0');
    const m = String(d.getMinutes()).padStart(2, '0');
    const s = String(d.getSeconds()).padStart(2, '0');
    return `${h}:${m}:${s}`;
  },

  getLocalDateTime(d = new Date()) {
    return `${this.getLocalDate(d)} ${this.getLocalTime(d)}`;
  },

  formatDisplayTime(val) {
    if (!val) return '-';
    const s = String(val);
    if (s.includes('T') && s.endsWith('Z')) {
      const d = new Date(s);
      if (!isNaN(d.getTime())) return this.getLocalTime(d);
    }
    if (s.length >= 19) return s.slice(11, 19);
    return s;
  },

  async init() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
    await LocalDB.init();

    const today = this.getLocalDate();
    document.getElementById('lap-tanggal').value = today;
    document.getElementById('lap-bulan').value = today.slice(0, 7);
    document.getElementById('riw-tanggal').value = today;

    document.getElementById('form-login').addEventListener('submit', (e) => { e.preventDefault(); this.login(); });
    document.getElementById('form-produk').addEventListener('submit', (e) => { e.preventDefault(); this.saveProduk(); });

    window.addEventListener('online', () => this.syncNow());

    const savedSession = await LocalDB.getKV('session');
    if (savedSession && savedSession.token) {
      this.state.token = savedSession.token;
      this.state.user = savedSession.user;
      this.state.cabang = savedSession.cabang;
      await this.enterApp();
    }
  },

  async apiCall(action, extra = {}) {
    const res = await fetch(GAS_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, token: this.state.token, ...extra })
    });
    const data = await res.json();
    if (data.status === 'unauthorized') {
      alert('Sesi habis, silakan login ulang.');
      this.logout();
      throw new Error('Unauthorized');
    }
    return data;
  },

  async login() {
    const username = document.getElementById('login-user').value.trim();
    const password = document.getElementById('login-pass').value;
    const errEl = document.getElementById('login-err');
    const btn = document.getElementById('btn-login');

    errEl.classList.add('hidden');
    btn.disabled = true;
    btn.textContent = 'Memeriksa...';

    try {
      const res = await this.apiCall('login', { username, password });
      if (res.status !== 'ok') throw new Error(res.message || 'Login gagal');

      this.state.token = res.token;
      this.state.user = res.user;
      this.state.cabang = res.cabang;
      await LocalDB.setKV('session', { token: res.token, user: res.user, cabang: res.cabang });
      await this.enterApp();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Masuk';
    }
  },

  async logout() {
    await LocalDB.setKV('session', null);
    location.reload();
  },

  async enterApp() {
    document.getElementById('view-login').classList.add('hidden');
    document.getElementById('view-app').classList.remove('hidden');

    const u = this.state.user;
    const scope = this.getScopeKey();

    document.getElementById('hdr-cabang').textContent = this.state.cabang ? this.state.cabang.nama_cabang : 'PUSAT (OWNER)';
    document.getElementById('hdr-user').textContent = `${u.nama_lengkap} (${u.role})`;

    if (u.role === 'OWNER') {
      document.getElementById('nav-kasir').classList.add('hidden');
      document.getElementById('nav-konversi').classList.add('hidden');
      document.getElementById('nav-master').classList.remove('hidden');
      document.getElementById('lap-cabang').classList.remove('hidden');
      document.getElementById('riw-cabang').classList.remove('hidden');
      document.getElementById('shift-title').textContent = 'Monitoring Shift Sedang OPEN (Semua Cabang)';
      document.getElementById('btn-refresh-shift').classList.remove('hidden');
    } else {
      document.getElementById('nav-kasir').classList.remove('hidden');
      document.getElementById('nav-konversi').classList.remove('hidden');
      document.getElementById('nav-master').classList.add('hidden');
      document.getElementById('lap-cabang').classList.add('hidden');
      document.getElementById('riw-cabang').classList.add('hidden');
      document.getElementById('shift-title').textContent = `Manajemen Shift — ${this.state.cabang?.nama_cabang || scope}`;
      document.getElementById('btn-refresh-shift').classList.add('hidden');
    }

    // Muat cache terisolasi per cabang/role
    this.state.produk = (await LocalDB.getKV('produk_' + scope)) || [];
    this.state.konversi = (await LocalDB.getKV('konversi_' + scope)) || [];

    // Isolasi activeShift khusus cabang kasir ini saja
    if (u.role === 'KASIR') {
      let savedShift = await LocalDB.getKV('activeShift_' + scope);

      // Bersihkan sisa key lama 'activeShift' agar tidak bocor ke cabang lain
      const legacyShift = await LocalDB.getKV('activeShift');
      if (legacyShift) {
        const isMine = legacyShift.kode_cabang === scope || String(legacyShift.shift_id || '').includes('-' + scope + '-');
        if (!savedShift && isMine && legacyShift.status === 'OPEN') {
          legacyShift.kode_cabang = scope;
          savedShift = legacyShift;
          await LocalDB.setKV('activeShift_' + scope, savedShift);
        }
        await LocalDB.setKV('activeShift', null);
      }

      // Pastikan shift yang dimuat benar-benar milik cabang ini
      if (savedShift && !(savedShift.kode_cabang === scope || String(savedShift.shift_id || '').includes('-' + scope + '-'))) {
        savedShift = null;
      }
      this.state.activeShift = savedShift || null;
    } else {
      this.state.activeShift = null;
    }

    this.renderProduk();
    this.renderKonversiOptions();
    this.renderMasterProduk();
    this.updateSyncBadge();

    if (u.role === 'OWNER') {
      this.switchTab('shift');
    } else {
      this.renderShift();
      this.switchTab('kasir');
    }

    if (navigator.onLine) {
      this.checkAndRefreshMaster();
      if (u.role === 'KASIR') {
        this.syncNow();
        if (!this.state.activeShift) this.loadKasirOpenShiftFromServer();
      }
    }
  },

  async loadKasirOpenShiftFromServer() {
    if (this.state.user?.role !== 'KASIR' || !navigator.onLine) return;
    try {
      const res = await this.apiCall('getMyOpenShift');
      if (res.status === 'ok' && res.shift && res.shift.kode_cabang === this.state.user.kode_cabang) {
        this.state.activeShift = res.shift;
        await LocalDB.setKV('activeShift_' + this.getScopeKey(), res.shift);
        this.renderShift();
        this.renderProduk();
      }
    } catch (e) { console.warn('Skip cek shift server:', e); }
  },

  async checkAndRefreshMaster(force = false) {
    try {
      const scope = this.getScopeKey();
      const localMeta = (await LocalDB.getKV('meta_' + scope)) || {};
      let needDownload = force || !this.state.produk.length;

      if (!needDownload) {
        const res = await this.apiCall('checkMeta');
        if (res.status !== 'ok') return;
        needDownload =
          localMeta.produk_version !== res.meta.produk_version ||
          localMeta.konversi_version !== res.meta.konversi_version;
      }

      if (needDownload) {
        const master = await this.apiCall('getMasterData');
        if (master.status === 'ok') {
          this.state.produk = master.produk;
          this.state.konversi = master.konversi;
          await LocalDB.setKV('produk_' + scope, master.produk);
          await LocalDB.setKV('konversi_' + scope, master.konversi);
          await LocalDB.setKV('meta_' + scope, master.meta);
          this.renderProduk();
          this.renderKonversiOptions();
          this.renderMasterProduk();
        }
      }
    } catch (e) { console.warn('Skip meta check:', e); }
  },

  switchTab(tab) {
    document.querySelectorAll('.tab-pane').forEach(el => el.classList.add('hidden'));
    document.getElementById('tab-' + tab).classList.remove('hidden');
    document.querySelectorAll('.tab-btn').forEach(b => {
      const active = b.dataset.tab === tab;
      b.classList.toggle('border-teal-700', active);
      b.classList.toggle('text-teal-700', active);
      b.classList.toggle('border-transparent', !active);
      b.classList.toggle('text-slate-500', !active);
    });
    if (tab === 'riwayat') this.renderRiwayatLokal();
    if (tab === 'shift') {
      if (this.state.user?.role === 'OWNER') this.loadOwnerOpenShifts();
      else this.renderShift();
    }
    if (tab === 'master') this.renderMasterProduk();
  },

  // --- KASIR ---
  renderProduk() {
    if (this.state.user?.role === 'OWNER') return;
    const q = (document.getElementById('search-produk').value || '').toLowerCase();
    const list = this.state.produk.filter(p =>
      p.status === 'AKTIF' &&
      (p.nama_produk.toLowerCase().includes(q) || p.kode_produk.toLowerCase().includes(q))
    );

    const warn = document.getElementById('shift-warning');
    if (!this.state.activeShift && this.state.user.role === 'KASIR') warn.classList.remove('hidden');
    else warn.classList.add('hidden');

    const el = document.getElementById('list-produk');
    el.innerHTML = list.map(p => {
      const harga = p.harga !== undefined ? p.harga : (p.harga_cbg1 || 0);
      return `
        <div onclick="App.addToCart('${p.kode_produk}')" class="bg-white p-3 rounded-xl shadow-sm border active:scale-95 transition cursor-pointer">
          <div class="text-[10px] text-slate-400">${p.kode_produk} • ${p.satuan}</div>
          <div class="font-semibold text-xs mt-0.5 line-clamp-2 min-h-[32px]">${p.nama_produk}</div>
          <div class="text-teal-700 font-bold text-sm mt-2">Rp ${ThermalPrinter.formatRp(harga)}</div>
        </div>
      `;
    }).join('') || '<div class="col-span-full text-center text-xs text-slate-400 py-8">Produk tidak ditemukan</div>';
  },

  addToCart(kode) {
    if (!this.state.activeShift && this.state.user.role === 'KASIR') {
      alert('Buka Shift terlebih dahulu sebelum transaksi.');
      this.switchTab('shift');
      return;
    }
    const p = this.state.produk.find(x => x.kode_produk === kode);
    if (!p) return;
    const harga = p.harga !== undefined ? p.harga : (p.harga_cbg1 || 0);
    const ex = this.state.cart.find(c => c.kode_produk === kode);
    if (ex) ex.qty++;
    else this.state.cart.push({ kode_produk: p.kode_produk, nama_produk: p.nama_produk, satuan: p.satuan, harga_satuan: harga, qty: 1 });
    this.updateCartBar();
  },

  updateCartBar() {
    const bar = document.getElementById('cart-bar');
    if (!this.state.cart.length) { bar.classList.add('hidden'); return; }
    bar.classList.remove('hidden');
    const qty = this.state.cart.reduce((s, i) => s + i.qty, 0);
    const total = this.state.cart.reduce((s, i) => s + (i.qty * i.harga_satuan), 0);
    document.getElementById('cart-count').textContent = `${qty} item`;
    document.getElementById('cart-total').textContent = `Rp ${ThermalPrinter.formatRp(total)}`;
  },

  openCheckout() {
    document.getElementById('modal-checkout').classList.remove('hidden');
    this.renderCheckoutItems();
    this.setMetode('TUNAI');
    this.recalcCheckout();
  },

  closeCheckout() {
    document.getElementById('modal-checkout').classList.add('hidden');
  },

  renderCheckoutItems() {
    document.getElementById('checkout-items').innerHTML = this.state.cart.map((c, idx) => `
      <div class="flex justify-between items-center bg-slate-50 p-2 rounded-lg">
        <div>
          <div class="font-semibold">${c.nama_produk}</div>
          <div class="text-slate-500">Rp ${ThermalPrinter.formatRp(c.harga_satuan)}</div>
        </div>
        <div class="flex items-center gap-2">
          <button onclick="App.qtyCart(${idx}, -1)" class="w-6 h-6 bg-slate-200 rounded font-bold">-</button>
          <span class="font-bold w-5 text-center">${c.qty}</span>
          <button onclick="App.qtyCart(${idx}, 1)" class="w-6 h-6 bg-teal-600 text-white rounded font-bold">+</button>
        </div>
      </div>
    `).join('');
  },

  qtyCart(idx, delta) {
    this.state.cart[idx].qty += delta;
    if (this.state.cart[idx].qty <= 0) this.state.cart.splice(idx, 1);
    this.updateCartBar();
    if (!this.state.cart.length) { this.closeCheckout(); return; }
    this.renderCheckoutItems();
    this.recalcCheckout();
  },

  setMetode(m) {
    this.state.metodeBayar = m;
    document.querySelectorAll('.metode-btn').forEach(b => {
      const act = b.dataset.m === m;
      b.classList.toggle('border-teal-700', act);
      b.classList.toggle('bg-teal-50', act);
      b.classList.toggle('border-2', act);
    });
    document.getElementById('box-tunai').classList.toggle('hidden', m !== 'TUNAI');
    this.recalcCheckout();
  },

  recalcCheckout() {
    const subtotal = this.state.cart.reduce((s, i) => s + (i.qty * i.harga_satuan), 0);
    const tipe = document.getElementById('chk-diskon-tipe').value;
    const nilai = Number(document.getElementById('chk-diskon-nilai').value) || 0;
    let diskon = 0;
    if (tipe === 'NOMINAL') diskon = Math.min(subtotal, nilai);
    else if (tipe === 'PERSEN') diskon = Math.round(subtotal * (Math.min(100, nilai) / 100));

    const grand = Math.max(0, subtotal - diskon);
    document.getElementById('chk-sub').textContent = 'Rp ' + ThermalPrinter.formatRp(subtotal);
    document.getElementById('chk-disc').textContent = '-Rp ' + ThermalPrinter.formatRp(diskon);
    document.getElementById('chk-grand').textContent = 'Rp ' + ThermalPrinter.formatRp(grand);

    const bayarInput = document.getElementById('chk-bayar');
    if (this.state.metodeBayar !== 'TUNAI') bayarInput.value = grand;
    const bayar = Number(bayarInput.value) || 0;
    const kembali = Math.max(0, bayar - grand);
    document.getElementById('chk-kembali').textContent = 'Rp ' + ThermalPrinter.formatRp(kembali);
    return { subtotal, tipe, nilai, diskon, grand, bayar, kembali };
  },

  async processCheckout() {
    const calc = this.recalcCheckout();
    if (this.state.metodeBayar === 'TUNAI' && calc.bayar < calc.grand) {
      alert('Uang tunai kurang dari total bayar.');
      return;
    }

    const now = new Date();
    const tgl = this.getLocalDate(now);
    const wkt = this.getLocalTime(now);
    const cbg = this.state.user.kode_cabang === 'ALL' ? 'CBG1' : this.state.user.kode_cabang;
    const rand = Math.random().toString(36).substring(2, 5).toUpperCase();
    const idTrx = `${cbg}-${tgl.replace(/-/g, '')}-${wkt.replace(/:/g, '')}-${rand}`;
    const noInv = `${cbg.replace('CBG', 'SM')}/${tgl.slice(2).replace(/-/g, '')}/${rand}`;

    const trx = {
      kode_cabang: cbg,
      id_transaksi: idTrx,
      no_invoice: noInv,
      tanggal: tgl,
      waktu: wkt,
      shift_id: this.state.activeShift ? this.state.activeShift.shift_id : '',
      kasir: this.state.user.nama_lengkap,
      subtotal: calc.subtotal,
      diskon_tipe: calc.tipe,
      diskon_nilai: calc.nilai,
      diskon_nominal: calc.diskon,
      grand_total: calc.grand,
      metode_bayar: this.state.metodeBayar,
      bayar: this.state.metodeBayar === 'TUNAI' ? calc.bayar : calc.grand,
      kembalian: this.state.metodeBayar === 'TUNAI' ? calc.kembali : 0,
      status: 'SELESAI',
      items: this.state.cart.map(i => ({ ...i, subtotal_item: i.qty * i.harga_satuan })),
      cabang_info: this.state.cabang
    };

    await LocalDB.put('queue_trx', trx);
    await LocalDB.put('history_trx', trx);

    if (this.state.activeShift) {
      const sh = this.state.activeShift;
      sh.kode_cabang = cbg;
      if (trx.metode_bayar === 'TUNAI') sh.omzet_tunai += trx.grand_total;
      else if (trx.metode_bayar === 'QRIS') sh.omzet_qris += trx.grand_total;
      else if (trx.metode_bayar === 'TRANSFER') sh.omzet_transfer += trx.grand_total;
      sh.total_omzet += trx.grand_total;
      sh.total_diskon += trx.diskon_nominal;
      sh.jumlah_trx += 1;
      await LocalDB.setKV('activeShift_' + cbg, sh);
      await LocalDB.put('queue_shift', sh);
      this.renderShift();
    }

    try { await ThermalPrinter.print(trx, this.state.cabang); } catch (e) { console.warn('Print skip:', e); }

    this.state.cart = [];
    this.updateCartBar();
    this.closeCheckout();
    this.updateSyncBadge();
    if (navigator.onLine) this.syncNow();
  },

  // --- RIWAYAT & CETAK ULANG INVOICE ---
  async renderRiwayatLokal() {
    const badge = document.getElementById('riw-source-badge');
    badge.textContent = 'Lokal (Offline)';
    badge.className = 'text-[10px] bg-teal-100 text-teal-800 px-2 py-0.5 rounded-full font-semibold';

    const tgl = document.getElementById('riw-tanggal').value;
    const cbg = this.state.user?.kode_cabang;
    let all = await LocalDB.getAll('history_trx');

    // Filter khusus cabang kasir jika bukan Owner
    if (this.state.user?.role === 'KASIR') {
      all = all.filter(x => x.kode_cabang === cbg || (!x.kode_cabang && String(x.id_transaksi || '').startsWith(cbg + '-')));
    }
    if (tgl) all = all.filter(x => x.tanggal === tgl);
    all.sort((a, b) => (b.tanggal + b.waktu).localeCompare(a.tanggal + a.waktu));

    this.state.riwayatList = all;
    this.drawRiwayatList();
  },

  async loadRiwayatServer() {
    if (!navigator.onLine) return alert('Tarik riwayat dari server membutuhkan koneksi internet.');
    const badge = document.getElementById('riw-source-badge');
    badge.textContent = 'Server (Online)';
    badge.className = 'text-[10px] bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full font-semibold';

    const el = document.getElementById('list-riwayat');
    el.innerHTML = '<div class="text-center text-xs py-6 text-slate-400">Memuat riwayat dari server...</div>';

    const tanggal = document.getElementById('riw-tanggal').value;
    const kode_cabang = document.getElementById('riw-cabang').value;

    const res = await this.apiCall('getRiwayat', { payload: { tanggal, kode_cabang } });
    if (res.status !== 'ok') {
      el.innerHTML = `<div class="text-red-600 text-xs text-center py-4">${res.message}</div>`;
      return;
    }

    this.state.riwayatList = res.data || [];
    this.drawRiwayatList();
  },

  drawRiwayatList() {
    const el = document.getElementById('list-riwayat');
    if (!this.state.riwayatList.length) {
      el.innerHTML = '<div class="text-center text-xs py-8 text-slate-400">Tidak ada transaksi pada tanggal ini.</div>';
      return;
    }

    el.innerHTML = this.state.riwayatList.map((trx, idx) => `
      <div onclick="App.openInvoiceModal(${idx})" class="bg-white p-3 rounded-xl shadow-sm border active:scale-[0.99] transition cursor-pointer">
        <div class="flex justify-between items-center">
          <span class="font-bold text-xs text-teal-800">${trx.no_invoice}</span>
          <span class="font-bold text-sm text-slate-800">Rp ${ThermalPrinter.formatRp(trx.grand_total)}</span>
        </div>
        <div class="flex justify-between items-center text-[11px] text-slate-500 mt-1">
          <span>${trx.tanggal} ${trx.waktu} • ${trx.kasir}</span>
          <span class="bg-slate-100 px-2 py-0.5 rounded font-semibold">${trx.metode_bayar}</span>
        </div>
        <div class="text-[10px] text-slate-400 mt-1">
          ${(trx.items || []).length} item • Ketuk untuk lihat &amp; cetak ulang struk
        </div>
      </div>
    `).join('');
  },

  openInvoiceModal(idx) {
    const trx = this.state.riwayatList[idx];
    if (!trx) return;
    this.state.selectedTrx = trx;
    const cabang = trx.cabang_info || this.state.cabang || { nama_cabang: 'PETSHOP SERBA MURAH' };

    const lines = [];
    lines.push((cabang.nama_cabang || 'PETSHOP SERBA MURAH').toUpperCase());
    if (cabang.alamat) lines.push(cabang.alamat);
    if (cabang.no_wa) lines.push('WA: ' + cabang.no_wa);
    lines.push('--------------------------------');
    lines.push(`No  : ${trx.no_invoice}`);
    lines.push(`Tgl : ${trx.tanggal} ${trx.waktu}`);
    lines.push(`Ksr : ${trx.kasir}`);
    lines.push('--------------------------------');
    (trx.items || []).forEach(it => {
      lines.push(it.nama_produk);
      lines.push(ThermalPrinter.padLine(`${it.qty} x ${ThermalPrinter.formatRp(it.harga_satuan)}`, ThermalPrinter.formatRp(it.subtotal_item)));
    });
    lines.push('--------------------------------');
    lines.push(ThermalPrinter.padLine('Subtotal', ThermalPrinter.formatRp(trx.subtotal)));
    if (trx.diskon_nominal > 0) {
      lines.push(ThermalPrinter.padLine('Diskon', '-' + ThermalPrinter.formatRp(trx.diskon_nominal)));
    }
    lines.push(ThermalPrinter.padLine('TOTAL', 'Rp ' + ThermalPrinter.formatRp(trx.grand_total)));
    lines.push(ThermalPrinter.padLine(`Bayar (${trx.metode_bayar})`, ThermalPrinter.formatRp(trx.bayar)));
    lines.push(ThermalPrinter.padLine('Kembali', ThermalPrinter.formatRp(trx.kembalian)));
    lines.push('--------------------------------');
    lines.push(cabang.footer_struk || 'Terima kasih sudah berbelanja');

    document.getElementById('invoice-preview-box').textContent = lines.join('\n');
    document.getElementById('modal-invoice').classList.remove('hidden');
  },

  closeInvoiceModal() {
    document.getElementById('modal-invoice').classList.add('hidden');
    this.state.selectedTrx = null;
  },

  async reprintInvoice() {
    if (!this.state.selectedTrx) return;
    const cabang = this.state.selectedTrx.cabang_info || this.state.cabang;
    try {
      await ThermalPrinter.print(this.state.selectedTrx, cabang);
    } catch (e) {
      alert('Gagal mencetak: ' + e.message);
    }
  },

  // --- SHIFT (KASIR PER CABANG & MONITORING OWNER) ---
  async loadOwnerOpenShifts() {
    const el = document.getElementById('shift-content');
    if (!navigator.onLine) {
      el.innerHTML = '<div class="text-xs text-amber-700 bg-amber-50 p-3 rounded-xl">Koneksi internet dibutuhkan untuk memantau shift cabang.</div>';
      return;
    }

    el.innerHTML = '<div class="text-center text-xs py-6 text-slate-400">Memuat shift yang sedang OPEN...</div>';
    try {
      const res = await this.apiCall('getOpenShifts');
      if (res.status !== 'ok') {
        el.innerHTML = `<div class="text-xs text-red-600">${res.message}</div>`;
        return;
      }

      const list = res.data || [];
      if (!list.length) {
        el.innerHTML = '<div class="text-center text-xs py-6 text-slate-400">Saat ini tidak ada shift yang sedang OPEN di seluruh cabang.</div>';
        return;
      }

      el.innerHTML = `<div class="space-y-3">` + list.map(sh => {
        const ekspektasiTunai = sh.modal_awal + sh.omzet_tunai;
        return `
          <div class="bg-teal-50 border border-teal-200 p-3 rounded-xl text-xs space-y-1">
            <div class="flex justify-between items-center">
              <span class="font-bold text-teal-900 text-sm">${sh.nama_cabang}</span>
              <span class="bg-emerald-600 text-white text-[10px] px-2 py-0.5 rounded-full font-bold">OPEN</span>
            </div>
            <div class="text-slate-600 font-semibold">${sh.shift_id}</div>
            <div class="text-slate-500">Kasir: <b>${sh.kasir}</b> • Tgl: ${sh.tanggal} • Buka: <b>${this.formatDisplayTime(sh.waktu_buka)}</b></div>
            <div class="grid grid-cols-2 gap-1 pt-2 border-t border-teal-200 mt-2">
              <span>Modal Awal:</span><span class="text-right font-semibold">Rp ${ThermalPrinter.formatRp(sh.modal_awal)}</span>
              <span>Omzet Tunai:</span><span class="text-right font-semibold">Rp ${ThermalPrinter.formatRp(sh.omzet_tunai)}</span>
              <span>Omzet QRIS:</span><span class="text-right font-semibold">Rp ${ThermalPrinter.formatRp(sh.omzet_qris)}</span>
              <span>Omzet Transfer:</span><span class="text-right font-semibold">Rp ${ThermalPrinter.formatRp(sh.omzet_transfer)}</span>
              <span class="font-bold">Total Omzet (${sh.jumlah_trx} trx):</span><span class="text-right font-bold text-teal-800">Rp ${ThermalPrinter.formatRp(sh.total_omzet)}</span>
              <span class="font-bold">Ekspektasi Tunai Laci:</span><span class="text-right font-bold">Rp ${ThermalPrinter.formatRp(ekspektasiTunai)}</span>
            </div>
          </div>
        `;
      }).join('') + `</div>`;
    } catch (e) {
      el.innerHTML = `<div class="text-xs text-red-600">Gagal memuat: ${e.message}</div>`;
    }
  },

  renderShift() {
    if (this.state.user?.role === 'OWNER') return;
    const el = document.getElementById('shift-content');
    const cbg = this.state.user.kode_cabang;
    const sh = this.state.activeShift;

    // Pastikan hanya menampilkan shift milik cabang kasir yang login
    const isValidOwnShift = sh && (sh.kode_cabang === cbg || String(sh.shift_id || '').includes('-' + cbg + '-'));

    if (!isValidOwnShift) {
      el.innerHTML = `
        <div class="space-y-3 text-xs">
          <p class="text-slate-500">Belum ada shift aktif untuk <b>${this.state.cabang?.nama_cabang || cbg}</b>. Masukkan modal awal kas di laci untuk memulai.</p>
          <input id="shf-modal" type="number" value="0" placeholder="Modal Awal (Rp)" class="w-full px-3 py-2.5 border rounded-xl text-sm" />
          <button onclick="App.openShift()" class="w-full bg-teal-700 text-white font-semibold py-3 rounded-xl">Buka Shift Sekarang</button>
        </div>`;
    } else {
      const ekspektasiTunai = sh.modal_awal + sh.omzet_tunai;
      el.innerHTML = `
        <div class="space-y-2 text-xs">
          <div class="bg-teal-50 p-3 rounded-xl space-y-1">
            <div class="font-bold text-teal-800">${sh.shift_id} (${sh.status})</div>
            <div>Cabang: <b>${this.state.cabang?.nama_cabang || cbg}</b> • Kasir: <b>${sh.kasir}</b> • Buka: <b>${this.formatDisplayTime(sh.waktu_buka)}</b></div>
            <div class="grid grid-cols-2 gap-1 pt-2 border-t mt-2">
              <span>Modal Awal:</span><span class="text-right font-semibold">Rp ${ThermalPrinter.formatRp(sh.modal_awal)}</span>
              <span>Omzet Tunai:</span><span class="text-right font-semibold">Rp ${ThermalPrinter.formatRp(sh.omzet_tunai)}</span>
              <span>Omzet QRIS:</span><span class="text-right font-semibold">Rp ${ThermalPrinter.formatRp(sh.omzet_qris)}</span>
              <span>Omzet Transfer:</span><span class="text-right font-semibold">Rp ${ThermalPrinter.formatRp(sh.omzet_transfer)}</span>
              <span class="font-bold">Total Omzet (${sh.jumlah_trx} trx):</span><span class="text-right font-bold text-teal-700">Rp ${ThermalPrinter.formatRp(sh.total_omzet)}</span>
              <span class="font-bold">Ekspektasi Tunai Laci:</span><span class="text-right font-bold">Rp ${ThermalPrinter.formatRp(ekspektasiTunai)}</span>
            </div>
          </div>
          <input id="shf-fisik" type="number" placeholder="Total Uang Tunai Fisik di Laci (Rp)" class="w-full px-3 py-2.5 border rounded-xl text-sm" />
          <input id="shf-catatan" type="text" placeholder="Catatan (jika ada selisih)" class="w-full px-3 py-2.5 border rounded-xl text-sm" />
          <button onclick="App.closeShift()" class="w-full bg-red-600 text-white font-semibold py-3 rounded-xl">Tutup Shift &amp; Kirim Laporan</button>
        </div>`;
    }
  },

  async openShift() {
    const now = new Date();
    const tgl = this.getLocalDate(now);
    const wkt = this.getLocalTime(now);
    const cbg = this.state.user.kode_cabang;
    const sh = {
      kode_cabang: cbg,
      shift_id: `SHF-${cbg}-${tgl.slice(2).replace(/-/g, '')}-${wkt.slice(0, 5).replace(':', '')}`,
      tanggal: tgl,
      kasir: this.state.user.nama_lengkap,
      waktu_buka: this.getLocalDateTime(now),
      waktu_tutup: '',
      modal_awal: Number(document.getElementById('shf-modal').value) || 0,
      omzet_tunai: 0, omzet_qris: 0, omzet_transfer: 0,
      total_omzet: 0, total_diskon: 0, jumlah_trx: 0,
      tunai_fisik: 0, selisih_tunai: 0, status: 'OPEN', catatan: ''
    };
    this.state.activeShift = sh;
    await LocalDB.setKV('activeShift_' + cbg, sh);
    await LocalDB.put('queue_shift', sh);
    this.renderShift();
    this.renderProduk();
    this.updateSyncBadge();
    if (navigator.onLine) this.syncNow();
  },

  async closeShift() {
    const sh = this.state.activeShift;
    if (!sh) return;
    const cbg = this.state.user.kode_cabang;
    const fisik = Number(document.getElementById('shf-fisik').value) || 0;
    sh.kode_cabang = cbg;
    sh.tunai_fisik = fisik;
    sh.selisih_tunai = fisik - (sh.modal_awal + sh.omzet_tunai);
    sh.waktu_tutup = this.getLocalDateTime(new Date());
    sh.status = 'CLOSED';
    sh.catatan = document.getElementById('shf-catatan').value || '';

    await LocalDB.put('queue_shift', sh);
    await LocalDB.setKV('activeShift_' + cbg, null);
    this.state.activeShift = null;
    this.renderShift();
    this.renderProduk();
    this.updateSyncBadge();
    if (navigator.onLine) await this.syncNow();
    alert('Shift berhasil ditutup.');
  },

  // --- KONVERSI ---
  renderKonversiOptions() {
    const sel = document.getElementById('konv-select');
    sel.innerHTML = this.state.konversi.map(k => {
      const pAsal = this.state.produk.find(p => p.kode_produk === k.kode_produk_asal);
      const pHasil = this.state.produk.find(p => p.kode_produk === k.kode_produk_hasil);
      return `<option value="${k.id_konversi}">${pAsal ? pAsal.nama_produk : k.kode_produk_asal} → ${pHasil ? pHasil.nama_produk : k.kode_produk_hasil} (x${k.rasio_hasil})</option>`;
    }).join('') || '<option value="">Belum ada aturan konversi</option>';
    this.updateKonvPreview();
  },

  updateKonvPreview() {
    const id = document.getElementById('konv-select').value;
    const qty = Number(document.getElementById('konv-qty').value) || 0;
    const k = this.state.konversi.find(x => x.id_konversi === id);
    const el = document.getElementById('konv-preview');
    if (!k) { el.textContent = '-'; return; }
    const pHasil = this.state.produk.find(p => p.kode_produk === k.kode_produk_hasil);
    el.innerHTML = `Hasil konversi: <b>${qty * k.rasio_hasil} ${pHasil ? pHasil.satuan : ''} ${pHasil ? pHasil.nama_produk : k.kode_produk_hasil}</b>`;
  },

  async submitKonversi() {
    const id = document.getElementById('konv-select').value;
    const qty = Number(document.getElementById('konv-qty').value) || 0;
    const k = this.state.konversi.find(x => x.id_konversi === id);
    if (!k || qty <= 0) return alert('Pilih aturan konversi dan jumlah valid.');

    const pAsal = this.state.produk.find(p => p.kode_produk === k.kode_produk_asal);
    const pHasil = this.state.produk.find(p => p.kode_produk === k.kode_produk_hasil);
    const now = new Date();
    const cbg = this.state.user.kode_cabang;

    const log = {
      kode_cabang: cbg,
      id_log: `LOG-${cbg}-${Date.now()}`,
      tanggal: this.getLocalDate(now),
      waktu: this.getLocalTime(now),
      kasir: this.state.user.nama_lengkap,
      kode_produk_asal: k.kode_produk_asal,
      nama_produk_asal: pAsal ? pAsal.nama_produk : k.kode_produk_asal,
      qty_asal: qty,
      kode_produk_hasil: k.kode_produk_hasil,
      nama_produk_hasil: pHasil ? pHasil.nama_produk : k.kode_produk_hasil,
      qty_hasil: qty * k.rasio_hasil,
      catatan: document.getElementById('konv-catatan').value || ''
    };

    await LocalDB.put('queue_konversi', log);
    document.getElementById('konv-catatan').value = '';
    this.updateSyncBadge();
    if (navigator.onLine) this.syncNow();
    alert('Log konversi tersimpan!');
  },

  // --- LAPORAN (DENGAN DRILL-DOWN RINCIAN PER SHIFT) ---
  toggleLapInput() {
    const tipe = document.getElementById('lap-tipe').value;
    document.getElementById('lap-tanggal').classList.toggle('hidden', tipe === 'bulanan');
    document.getElementById('lap-bulan').classList.toggle('hidden', tipe !== 'bulanan');
  },

  toggleLapShiftDetail(idx) {
    const box = document.getElementById(`lap-shift-detail-${idx}`);
    if (box) box.classList.toggle('hidden');
  },

  async loadLaporan() {
    if (!navigator.onLine) return alert('Laporan membutuhkan koneksi internet.');
    const tipe = document.getElementById('lap-tipe').value;
    const kode_cabang = document.getElementById('lap-cabang').value;
    const tanggal = document.getElementById('lap-tanggal').value;
    const bulan = document.getElementById('lap-bulan').value;
    const el = document.getElementById('lap-result');
    el.innerHTML = '<div class="text-center text-xs py-6 text-slate-400">Memuat laporan...</div>';

    const res = await this.apiCall('getLaporan', { payload: { tipe, kode_cabang, tanggal, bulan } });
    if (res.status !== 'ok') { el.innerHTML = `<div class="text-red-600 text-xs">${res.message}</div>`; return; }

    if (tipe === 'shift') {
      el.innerHTML = res.data.map(s => `
        <div class="bg-white p-3 rounded-xl shadow-sm text-xs space-y-1">
          <div class="flex justify-between font-bold"><span>${s.nama_cabang} • ${s.kasir}</span><span class="text-teal-700">${s.status}</span></div>
          <div class="text-slate-400">${s.shift_id} (${s.tanggal} • ${this.formatDisplayTime(s.waktu_buka)} - ${this.formatDisplayTime(s.waktu_tutup)})</div>
          <div class="grid grid-cols-3 gap-1 pt-1 border-t">
            <div>Tunai: <b>${ThermalPrinter.formatRp(s.omzet_tunai)}</b></div>
            <div>QRIS: <b>${ThermalPrinter.formatRp(s.omzet_qris)}</b></div>
            <div>Trf: <b>${ThermalPrinter.formatRp(s.omzet_transfer)}</b></div>
          </div>
          <div class="flex justify-between pt-1 border-t">
            <span>Total Omzet: <b>Rp ${ThermalPrinter.formatRp(s.total_omzet)}</b></span>
            <span>Selisih: <b class="${s.selisih_tunai < 0 ? 'text-red-600' : 'text-teal-700'}">Rp ${ThermalPrinter.formatRp(s.selisih_tunai)}</b></span>
          </div>
        </div>
      `).join('') || '<div class="text-center text-xs py-6 text-slate-400">Tidak ada data shift</div>';
    } else {
      el.innerHTML = res.data.map((r, idx) => {
        const shifts = r.shifts || [];
        const shiftHtml = shifts.length
          ? shifts.map(s => `
              <div class="bg-slate-50 border rounded-lg p-2.5 text-[11px] space-y-1">
                <div class="flex justify-between font-bold text-slate-700">
                  <span>${s.shift_id} • ${s.kasir}</span>
                  <span class="${s.status === 'OPEN' ? 'text-emerald-600' : 'text-slate-500'}">${s.status}</span>
                </div>
                <div class="text-[10px] text-slate-400">${s.tanggal} • Buka: ${this.formatDisplayTime(s.waktu_buka)} • Tutup: ${this.formatDisplayTime(s.waktu_tutup)}</div>
                <div class="grid grid-cols-3 gap-1 pt-1 border-t">
                  <div>Tunai: <b>${ThermalPrinter.formatRp(s.omzet_tunai)}</b></div>
                  <div>QRIS: <b>${ThermalPrinter.formatRp(s.omzet_qris)}</b></div>
                  <div>Trf: <b>${ThermalPrinter.formatRp(s.omzet_transfer)}</b></div>
                </div>
                <div class="flex justify-between pt-1 border-t font-bold text-teal-800">
                  <span>Omzet Shift (${s.jumlah_trx} trx)</span>
                  <span>Rp ${ThermalPrinter.formatRp(s.total_omzet)}</span>
                </div>
              </div>
            `).join('')
          : '<div class="text-[11px] text-slate-400 italic py-1">Tidak ada rincian shift pada periode ini.</div>';

        return `
          <div onclick="App.toggleLapShiftDetail(${idx})" class="bg-white p-3 rounded-xl shadow-sm text-xs space-y-1 cursor-pointer border hover:border-teal-500 transition">
            <div class="flex justify-between font-bold text-sm">
              <span>${r.nama_cabang}</span>
              <span class="text-teal-700">Rp ${ThermalPrinter.formatRp(r.total_omzet)}</span>
            </div>
            <div class="flex justify-between text-slate-400 text-[11px]">
              <span>Periode: ${r.periode} • ${r.jumlah_trx} transaksi</span>
              <span class="text-teal-700 font-semibold">${shifts.length} shift ▾</span>
            </div>
            <div class="grid grid-cols-3 gap-1 pt-1 border-t">
              <div>Tunai: <b>${ThermalPrinter.formatRp(r.omzet_tunai)}</b></div>
              <div>QRIS: <b>${ThermalPrinter.formatRp(r.omzet_qris)}</b></div>
              <div>Transfer: <b>${ThermalPrinter.formatRp(r.omzet_transfer)}</b></div>
            </div>
            <div id="lap-shift-detail-${idx}" class="hidden pt-2 mt-2 border-t space-y-2" onclick="event.stopPropagation()">
              <div class="text-[11px] font-bold text-slate-600">Rincian Omzet per Shift:</div>
              ${shiftHtml}
            </div>
          </div>
        `;
      }).join('') || '<div class="text-center text-xs py-6 text-slate-400">Tidak ada data</div>';
    }
  },

  // --- MASTER PRODUK CRUD (OWNER) ---
  renderMasterProduk() {
    if (this.state.user?.role !== 'OWNER') return;
    const q = (document.getElementById('search-master-produk')?.value || '').toLowerCase().trim();
    const list = this.state.produk.filter(p =>
      !q ||
      String(p.kode_produk || '').toLowerCase().includes(q) ||
      String(p.nama_produk || '').toLowerCase().includes(q) ||
      String(p.kategori || '').toLowerCase().includes(q)
    );

    const el = document.getElementById('list-master-produk');
    el.innerHTML = list.map(p => `
      <div class="bg-white p-3 rounded-xl shadow-sm border text-xs space-y-1.5">
        <div class="flex justify-between items-start gap-2">
          <div>
            <div class="font-bold text-slate-800">${p.kode_produk} — ${p.nama_produk}</div>
            <div class="text-[11px] text-slate-500 mt-0.5">
              ${p.kategori || 'Lainnya'} • Satuan: ${p.satuan || '-'} •
              <span class="${p.status === 'AKTIF' ? 'text-emerald-600 font-semibold' : 'text-red-500 font-semibold'}">${p.status || 'AKTIF'}</span>
            </div>
          </div>
          <div class="flex gap-1.5 shrink-0">
            <button type="button" onclick="App.editProduk('${p.kode_produk}')" class="bg-amber-100 text-amber-800 px-2.5 py-1 rounded-lg font-semibold">Edit</button>
            <button type="button" onclick="App.deleteProduk('${p.kode_produk}')" class="bg-red-100 text-red-700 px-2.5 py-1 rounded-lg font-semibold">Hapus</button>
          </div>
        </div>
        <div class="text-[11px] text-slate-600 pt-1.5 border-t">
          SM1: <b>${ThermalPrinter.formatRp(p.harga_cbg1)}</b> |
          SM2: <b>${ThermalPrinter.formatRp(p.harga_cbg2)}</b> |
          SM3: <b>${ThermalPrinter.formatRp(p.harga_cbg3)}</b> |
          SM4: <b>${ThermalPrinter.formatRp(p.harga_cbg4)}</b> |
          SM5: <b>${ThermalPrinter.formatRp(p.harga_cbg5)}</b>
        </div>
      </div>
    `).join('') || '<div class="text-center text-xs text-slate-400 py-8">Produk tidak ditemukan.</div>';
  },

  editProduk(kode) {
    const p = this.state.produk.find(x => x.kode_produk === kode);
    if (!p) return;
    document.getElementById('mp-form-title').textContent = `Edit Produk: ${p.kode_produk}`;
    document.getElementById('btn-mp-cancel').classList.remove('hidden');
    document.getElementById('btn-mp-submit').textContent = 'Simpan Perubahan';

    const kodeEl = document.getElementById('mp-kode');
    kodeEl.value = p.kode_produk;
    kodeEl.readOnly = true;

    document.getElementById('mp-nama').value = p.nama_produk;
    const katVal = KATEGORI_LIST.includes(p.kategori) ? p.kategori : 'Lainnya';
    document.getElementById('mp-kat').value = katVal;
    document.getElementById('mp-sat').value = p.satuan;
    document.getElementById('mp-h1').value = p.harga_cbg1;
    document.getElementById('mp-h2').value = p.harga_cbg2;
    document.getElementById('mp-h3').value = p.harga_cbg3;
    document.getElementById('mp-h4').value = p.harga_cbg4;
    document.getElementById('mp-h5').value = p.harga_cbg5;
    document.getElementById('mp-status').value = p.status || 'AKTIF';

    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  resetProdukForm() {
    document.getElementById('form-produk').reset();
    const kodeEl = document.getElementById('mp-kode');
    kodeEl.value = '';
    kodeEl.readOnly = false;
    document.getElementById('mp-form-title').textContent = 'Tambah Produk Baru';
    document.getElementById('btn-mp-cancel').classList.add('hidden');
    document.getElementById('btn-mp-submit').textContent = 'Simpan Produk Baru';
  },

  async saveProduk() {
    if (!navigator.onLine) return alert('Menyimpan master produk membutuhkan koneksi internet.');
    const btn = document.getElementById('btn-mp-submit');
    btn.disabled = true;
    const origText = btn.textContent;
    btn.textContent = 'Menyimpan...';

    try {
      const payload = {
        kode_produk: document.getElementById('mp-kode').value.trim(),
        nama_produk: document.getElementById('mp-nama').value.trim(),
        kategori: document.getElementById('mp-kat').value,
        satuan: document.getElementById('mp-sat').value.trim(),
        harga_cbg1: document.getElementById('mp-h1').value,
        harga_cbg2: document.getElementById('mp-h2').value,
        harga_cbg3: document.getElementById('mp-h3').value,
        harga_cbg4: document.getElementById('mp-h4').value,
        harga_cbg5: document.getElementById('mp-h5').value,
        status: document.getElementById('mp-status').value
      };
      const res = await this.apiCall('saveProduk', { payload });
      if (res.status === 'ok') {
        alert('Produk tersimpan: ' + res.kode_produk);
        this.resetProdukForm();
        await this.checkAndRefreshMaster(true);
      } else {
        alert(res.message);
      }
    } finally {
      btn.disabled = false;
      if (btn.textContent === 'Menyimpan...') btn.textContent = origText;
    }
  },

  async deleteProduk(kode) {
    if (!navigator.onLine) return alert('Menghapus master produk membutuhkan koneksi internet.');
    const p = this.state.produk.find(x => x.kode_produk === kode);
    if (!p) return;

    const ok = confirm(`Yakin ingin menghapus produk "${p.kode_produk} — ${p.nama_produk}"?\nData akan dihapus permanen dari Master Produk.`);
    if (!ok) return;

    const res = await this.apiCall('deleteProduk', { payload: { kode_produk: kode } });
    if (res.status === 'ok') {
      if (document.getElementById('mp-kode').value === kode) this.resetProdukForm();
      alert('Produk berhasil dihapus: ' + kode);
      await this.checkAndRefreshMaster(true);
    } else {
      alert(res.message || 'Gagal menghapus produk');
    }
  },

  // --- SYNC ENGINE (TERISOLASI PER CABANG) & PRINTER ---
  async getMyQueuedData() {
    const cbg = this.state.user?.kode_cabang;
    if (!cbg || cbg === 'ALL') return { transactions: [], shifts: [], konversi: [] };

    const allT = await LocalDB.getAll('queue_trx');
    const allS = await LocalDB.getAll('queue_shift');
    const allK = await LocalDB.getAll('queue_konversi');

    const isMine = (item, idField) =>
      item.kode_cabang === cbg || (!item.kode_cabang && String(item[idField] || '').includes(cbg));

    return {
      transactions: allT.filter(x => isMine(x, 'id_transaksi')),
      shifts: allS.filter(x => isMine(x, 'shift_id')),
      konversi: allK.filter(x => isMine(x, 'id_log'))
    };
  },

  async updateSyncBadge() {
    const { transactions, shifts, konversi } = await this.getMyQueuedData();
    const pending = transactions.length + shifts.length + konversi.length;
    document.getElementById('sync-label').textContent = pending > 0 ? `Sync (${pending})` : 'Synced';
    document.getElementById('sync-dot').className = `w-2 h-2 rounded-full ${pending > 0 ? 'bg-amber-400' : 'bg-emerald-400'}`;
  },

  async syncNow() {
    if (!navigator.onLine) return;
    const { transactions, shifts, konversi } = await this.getMyQueuedData();
    if (!transactions.length && !shifts.length && !konversi.length) return;

    try {
      const res = await this.apiCall('syncBatch', { payload: { transactions, shifts, konversi } });
      if (res.status === 'ok') {
        for (const id of res.synced.transactions) await LocalDB.del('queue_trx', id);
        for (const id of res.synced.shifts) await LocalDB.del('queue_shift', id);
        for (const id of res.synced.konversi) await LocalDB.del('queue_konversi', id);
        this.updateSyncBadge();
      }
    } catch (e) { console.warn('Sync pending:', e); }
  },

  async connectPrinter() {
    try {
      const name = await ThermalPrinter.connect();
      alert('Terhubung ke printer: ' + name);
    } catch (e) {
      alert(e.message + '\n\nJika memakai printer Bluetooth Classic, install aplikasi RawBT dari Play Store lalu cetak langsung.');
    }
  }
};

window.addEventListener('DOMContentLoaded', () => App.init());
