// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title Pendaftaran Membership Gym (Bab 13)
/// @notice Demonstrasi: member mendaftar & membayar pakai ETH, owner mengelola harga dan dana.
contract GymMembership {
    // ===== Tipe data =====
    enum Paket { Harian, Bulanan, Tahunan }

    struct Member {
        string nama;
        Paket paket;
        uint256 berlakuSampai; // timestamp (detik)
        bool terdaftar;
    }

    // ===== State =====
    address public owner;
    mapping(address => Member) public members;
    address[] public daftarMember;
    mapping(Paket => uint256) public harga;  // dalam wei
    mapping(Paket => uint256) public durasi; // dalam detik

    // ===== Custom error (fitur eksplorasi) =====
    error BukanOwner();
    error SudahTerdaftar();
    error BelumTerdaftar();
    error UangKurang(uint256 dibutuhkan, uint256 dikirim);
    error TidakAdaDana();
    error TransferGagal();

    // ===== Event =====
    event MemberDaftar(address indexed member, string nama, Paket paket, uint256 berlakuSampai);
    event MemberPerpanjang(address indexed member, Paket paket, uint256 berlakuSampai);
    event HargaDiubah(Paket paket, uint256 hargaBaru);
    event DanaDitarik(address indexed owner, uint256 jumlah);

    // ===== Modifier =====
    modifier hanyaOwner() {
        if (msg.sender != owner) revert BukanOwner();
        _;
    }

    constructor() {
        owner = msg.sender;
        harga[Paket.Harian] = 0.01 ether;
        harga[Paket.Bulanan] = 0.1 ether;
        harga[Paket.Tahunan] = 1 ether;
        durasi[Paket.Harian] = 1 days;
        durasi[Paket.Bulanan] = 30 days;
        durasi[Paket.Tahunan] = 365 days;
    }

    // ===== Fungsi member =====
    function daftar(string calldata nama, Paket paket) external payable {
        if (members[msg.sender].terdaftar) revert SudahTerdaftar();
        uint256 lebih = _cekBayar(paket);
        uint256 sampai = block.timestamp + durasi[paket];
        members[msg.sender] = Member(nama, paket, sampai, true);
        daftarMember.push(msg.sender);
        emit MemberDaftar(msg.sender, nama, paket, sampai);
        _kembalikan(lebih); // interaksi eksternal paling akhir
    }

    function perpanjang(Paket paket) external payable {
        Member storage m = members[msg.sender];
        if (!m.terdaftar) revert BelumTerdaftar();
        uint256 lebih = _cekBayar(paket);
        // jika masih aktif, perpanjang dari tanggal berakhir; jika sudah habis, mulai dari sekarang
        uint256 mulai = m.berlakuSampai > block.timestamp ? m.berlakuSampai : block.timestamp;
        m.berlakuSampai = mulai + durasi[paket];
        m.paket = paket;
        emit MemberPerpanjang(msg.sender, paket, m.berlakuSampai);
        _kembalikan(lebih);
    }

    function aktif(address alamat) public view returns (bool) {
        return members[alamat].berlakuSampai > block.timestamp;
    }

    function sisaDetik(address alamat) external view returns (uint256) {
        uint256 sampai = members[alamat].berlakuSampai;
        if (sampai <= block.timestamp) return 0;
        return sampai - block.timestamp;
    }

    function jumlahMember() external view returns (uint256) {
        return daftarMember.length;
    }

    // ===== Fungsi owner =====
    function ubahHarga(Paket paket, uint256 hargaBaru) external hanyaOwner {
        harga[paket] = hargaBaru;
        emit HargaDiubah(paket, hargaBaru);
    }

    /// @dev Untuk keperluan uji: perpendek durasi agar kedaluwarsa bisa dicoba cepat.
    function ubahDurasi(Paket paket, uint256 detik) external hanyaOwner {
        durasi[paket] = detik;
    }

    function saldoKontrak() external view returns (uint256) {
        return address(this).balance;
    }

    function tarikDana() external hanyaOwner {
        uint256 jumlah = address(this).balance;
        if (jumlah == 0) revert TidakAdaDana();
        (bool ok, ) = owner.call{value: jumlah}("");
        if (!ok) revert TransferGagal();
        emit DanaDitarik(owner, jumlah);
    }

    // ===== Internal =====
    /// @dev Memeriksa pembayaran, mengembalikan jumlah kelebihan bayar (belum dikirim).
    function _cekBayar(Paket paket) internal view returns (uint256) {
        uint256 biaya = harga[paket];
        if (msg.value < biaya) revert UangKurang(biaya, msg.value);
        return msg.value - biaya;
    }

    /// @dev Mengirim kembali kelebihan bayar. Dipanggil setelah state diperbarui.
    function _kembalikan(uint256 lebih) internal {
        if (lebih > 0) {
            (bool ok, ) = msg.sender.call{value: lebih}("");
            if (!ok) revert TransferGagal();
        }
    }
}
