import { ethers } from "ethers";
import { GYM_ADDRESS, SEPOLIA_CHAIN_ID } from "./config.js";

// ABI minimum (human-readable) yang cocok dengan GymMembership.sol.
// enum Paket pada ABI bertipe uint8: 0 = Harian, 1 = Bulanan, 2 = Tahunan.
const ABI = [
  "function owner() view returns (address)",
  "function members(address) view returns (string nama, uint8 paket, uint256 berlakuSampai, bool terdaftar)",
  "function harga(uint8) view returns (uint256)",
  "function durasi(uint8) view returns (uint256)",
  "function aktif(address) view returns (bool)",
  "function sisaDetik(address) view returns (uint256)",
  "function jumlahMember() view returns (uint256)",
  "function saldoKontrak() view returns (uint256)",
  "function daftar(string nama, uint8 paket) payable",
  "function perpanjang(uint8 paket) payable",
  "function ubahHarga(uint8 paket, uint256 hargaBaru)",
  "function ubahDurasi(uint8 paket, uint256 detik)",
  "function tarikDana()",
  "error BukanOwner()",
  "error SudahTerdaftar()",
  "error BelumTerdaftar()",
  "error UangKurang(uint256 dibutuhkan, uint256 dikirim)",
  "error TidakAdaDana()",
  "error TransferGagal()"
];
const NAMA_PAKET = ["Harian", "Bulanan", "Tahunan"];

const $ = (id) => document.getElementById(id);
const inform = (msg, jenis = "") => {
  const el = $("status");
  el.textContent = msg;
  el.className = "status" + (jenis ? " " + jenis : "");
};

let provider;
let signer;
let contract;
let akunSaya = "";
let alamatOwner = "";
let hargaPaket = [0n, 0n, 0n];

function periksaAlamat() {
  if (!ethers.isAddress(GYM_ADDRESS)) {
    throw new Error("Isi GYM_ADDRESS yang valid pada config.js (hasil deploy ke Sepolia).");
  }
}

async function periksaJaringan() {
  const jaringan = await provider.getNetwork();
  $("network").textContent = `${jaringan.name} (chainId ${jaringan.chainId})`;
  if (jaringan.chainId !== SEPOLIA_CHAIN_ID) {
    throw new Error("MetaMask bukan pada Sepolia (chainId 11155111). Pindahkan jaringan lalu hubungkan ulang.");
  }
}

function formatDurasi(detik) {
  let s = Number(detik);
  if (s <= 0) return "0 detik";
  const hari = Math.floor(s / 86400); s %= 86400;
  const jam = Math.floor(s / 3600); s %= 3600;
  const menit = Math.floor(s / 60); s %= 60;
  const bagian = [];
  if (hari) bagian.push(`${hari} hari`);
  if (jam) bagian.push(`${jam} jam`);
  if (menit) bagian.push(`${menit} menit`);
  if (s || bagian.length === 0) bagian.push(`${s} detik`);
  return bagian.join(" ");
}

// Menerjemahkan error kontrak (custom error) menjadi pesan yang mudah dibaca.
function pesanError(err) {
  if (err?.code === "ACTION_REJECTED") return "Transaksi dibatalkan oleh pengguna di MetaMask.";
  const r = err?.revert;
  if (r) {
    switch (r.name) {
      case "BukanOwner": return "Ditolak: hanya owner yang boleh memanggil fungsi ini (BukanOwner).";
      case "SudahTerdaftar": return "Ditolak: akun ini sudah terdaftar. Gunakan Perpanjang (SudahTerdaftar).";
      case "BelumTerdaftar": return "Ditolak: akun ini belum terdaftar. Gunakan Daftar dulu (BelumTerdaftar).";
      case "UangKurang":
        return `Ditolak: uang kurang. Dibutuhkan ${ethers.formatEther(r.args[0])} ETH, dikirim ${ethers.formatEther(r.args[1])} ETH (UangKurang).`;
      case "TidakAdaDana": return "Ditolak: saldo kontrak 0, tidak ada dana untuk ditarik (TidakAdaDana).";
      case "TransferGagal": return "Pengiriman ETH gagal (TransferGagal).";
    }
  }
  return err?.shortMessage || err?.message || String(err);
}

async function hubungkan() {
  try {
    if (!window.ethereum) throw new Error("MetaMask tidak ditemukan. Pasang ekstensi MetaMask di browser.");
    periksaAlamat();
    provider = new ethers.BrowserProvider(window.ethereum);
    await provider.send("eth_requestAccounts", []);
    await periksaJaringan();
    signer = await provider.getSigner();
    akunSaya = await signer.getAddress();
    contract = new ethers.Contract(GYM_ADDRESS, ABI, signer);
    $("account").textContent = akunSaya;
    inform("Dompet terhubung. Memuat data smart contract...");
    await muatData();
  } catch (err) { inform(`Gagal menghubungkan: ${pesanError(err)}`, "error"); }
}

async function muatData() {
  try {
    if (!contract) throw new Error("Klik Hubungkan MetaMask terlebih dahulu.");
    await periksaJaringan();
    const [owner, jumlah, saldo] = await Promise.all([
      contract.owner(), contract.jumlahMember(), contract.saldoKontrak()
    ]);
    alamatOwner = owner;
    $("owner").textContent = owner;
    $("jumlahMember").textContent = jumlah.toString();
    $("saldo").textContent = `${ethers.formatEther(saldo)} ETH`;
    $("peran").textContent = owner.toLowerCase() === akunSaya.toLowerCase() ? "Owner" : "Bukan owner (member/pengunjung)";

    const baris = [];
    for (let i = 0; i < 3; i++) {
      const [h, d] = await Promise.all([contract.harga(i), contract.durasi(i)]);
      hargaPaket[i] = h;
      baris.push(`<tr><td>${NAMA_PAKET[i]}</td><td>${ethers.formatEther(h)} ETH</td><td>${formatDurasi(d)}</td></tr>`);
    }
    $("tabelPaket").innerHTML = baris.join("");
    isiHargaOtomatis();
    await cekKeanggotaan(true);
    inform("Data berhasil dibaca dari Sepolia.", "ok");
  } catch (err) { inform(`Gagal membaca: ${pesanError(err)}`, "error"); }
}

async function cekKeanggotaan(diam = false) {
  try {
    if (!contract) throw new Error("Klik Hubungkan MetaMask terlebih dahulu.");
    const teks = $("alamatCek").value.trim();
    const alamat = teks === "" ? akunSaya : teks;
    if (!ethers.isAddress(alamat)) throw new Error("Alamat yang dicek tidak valid.");
    const [m, aktif, sisa] = await Promise.all([
      contract.members(alamat), contract.aktif(alamat), contract.sisaDetik(alamat)
    ]);
    if (!m.terdaftar) {
      ["mNama", "mPaket", "mSampai", "mSisa"].forEach((id) => { $(id).textContent = "-"; });
      $("mAktif").textContent = "Belum terdaftar";
    } else {
      $("mNama").textContent = m.nama;
      $("mPaket").textContent = NAMA_PAKET[Number(m.paket)];
      $("mAktif").textContent = aktif ? "Aktif" : "Kedaluwarsa";
      $("mSampai").textContent = new Date(Number(m.berlakuSampai) * 1000).toLocaleString("id-ID");
      $("mSisa").textContent = formatDurasi(sisa);
    }
    if (!diam) inform("Keanggotaan berhasil dibaca.", "ok");
  } catch (err) { inform(`Gagal cek keanggotaan: ${pesanError(err)}`, "error"); }
}

function isiHargaOtomatis() {
  const i = Number($("inPaket").value);
  $("inEth").value = ethers.formatEther(hargaPaket[i]);
}

// Pola umum untuk semua transaksi: periksa jaringan, kirim, tunggu receipt, muat ulang data.
async function kirimTransaksi(tombol, buatTx) {
  const semua = document.querySelectorAll("button");
  try {
    if (!contract) throw new Error("Hubungkan MetaMask terlebih dahulu.");
    await periksaJaringan();
    semua.forEach((b) => { b.disabled = true; });
    inform("Konfirmasi transaksi melalui MetaMask...");
    const tx = await buatTx();
    inform(`Transaksi dikirim: ${tx.hash}. Menunggu konfirmasi blok...`);
    const receipt = await tx.wait();
    if (receipt.status !== 1) throw new Error("Transaksi tidak berhasil.");
    await muatData();
    inform(`Transaksi berhasil! Hash: ${tx.hash} — https://sepolia.etherscan.io/tx/${tx.hash}`, "ok");
  } catch (err) { inform(`Transaksi gagal: ${pesanError(err)}`, "error"); }
  finally { semua.forEach((b) => { b.disabled = false; }); }
}

function bacaEth(teks) {
  try { return ethers.parseEther(teks.trim()); }
  catch { throw new Error("Jumlah ETH tidak valid. Contoh: 0.1"); }
}

$("formMember").addEventListener("submit", (event) => {
  event.preventDefault();
  const aksi = event.submitter?.dataset.aksi;
  const paket = Number($("inPaket").value);
  kirimTransaksi(event.submitter, async () => {
    const value = bacaEth($("inEth").value);
    if (aksi === "daftar") {
      const nama = $("inNama").value.trim();
      if (nama === "") throw new Error("Nama wajib diisi untuk pendaftaran.");
      return contract.daftar(nama, paket, { value });
    }
    return contract.perpanjang(paket, { value });
  });
});

$("hargaBtn").addEventListener("click", () => kirimTransaksi($("hargaBtn"), async () => {
  const hargaBaru = bacaEth($("ownHarga").value);
  return contract.ubahHarga(Number($("ownPaket").value), hargaBaru);
}));

$("durasiBtn").addEventListener("click", () => kirimTransaksi($("durasiBtn"), async () => {
  const teks = $("ownDurasi").value.trim();
  if (!/^\d+$/.test(teks)) throw new Error("Durasi harus bilangan bulat (detik).");
  return contract.ubahDurasi(Number($("ownPaket").value), BigInt(teks));
}));

$("tarikBtn").addEventListener("click", () => kirimTransaksi($("tarikBtn"), async () => contract.tarikDana()));

$("connectBtn").addEventListener("click", hubungkan);
$("refreshBtn").addEventListener("click", muatData);
$("cekBtn").addEventListener("click", () => cekKeanggotaan(false));
$("inPaket").addEventListener("change", isiHargaOtomatis);

if (window.ethereum?.on) {
  window.ethereum.on("accountsChanged", () => {
    contract = null;
    $("account").textContent = "Akun berubah — hubungkan ulang";
    $("peran").textContent = "-";
    inform("Akun berubah. Hubungkan kembali MetaMask.");
  });
  window.ethereum.on("chainChanged", () => {
    contract = null;
    $("network").textContent = "Jaringan berubah — hubungkan ulang";
    inform("Jaringan berubah. Hubungkan kembali MetaMask.");
  });
}
