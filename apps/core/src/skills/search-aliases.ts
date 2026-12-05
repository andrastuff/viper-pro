// Optional bilingual vocabulary for bundled skills. Unknown skills use their own metadata.
const aliases: Readonly<Record<string, readonly string[]>> = {
  'office-docs': ['buat laporan', 'dokumen word', 'presentasi', 'powerpoint', 'deck', 'memo', 'pdf', 'pptx', 'docx'],
  'email-smtp': ['kirim email', 'surel', 'pengingat', 'pemberitahuan'],
  'python-data-plotter': ['grafik', 'plot', 'tren', 'analisis data', 'grafik csv'],
  'media-downloader': ['unduh video', 'ambil audio', 'ekstrak audio', 'tautan video'],
  'news-short-video': ['video berita', 'klip berita', 'presenter', 'berita vertikal'],
  'narrated-slideshow': ['slideshow foto', 'slide foto', 'narasi foto', 'voice-over'],
  'systematic-debugging': ['akar masalah', 'penyebab bug', 'telusuri crash', 'cari penyebab error'],
  'test-driven-development': ['uji gagal dulu', 'tes dulu', 'TDD'],
  'superpowers-writing-plans': ['rencana implementasi', 'rencana fitur', 'langkah pengembangan'],
  'superpowers-verification-before-completion': ['verifikasi akhir', 'buktikan hasil', 'sebelum menyatakan selesai'],
  'postgres-doctor': ['kesehatan postgresql', 'koneksi aktif', 'bloat tabel'],
  'arxiv': ['paper ilmiah', 'publikasi akademik', 'makalah penelitian'],
  'codebase-inspection': ['jumlah baris kode', 'jumlah file', 'statistik repositori', 'bahasa pemrograman'],
  'document-to-action-items': ['kewajiban', 'tenggat', 'kontrak', 'perjanjian', 'deadline'],
  'conversation-journal': ['simpan keputusan', 'catat diskusi', 'riwayat obrolan'],
  'architecture-diagram': ['diagram arsitektur', 'topologi layanan', 'microservice', 'diagram svg'],
  'superpowers-executing-plans': ['kerjakan rencana', 'jalankan rencana'],
  'superpowers-receiving-code-review': ['tanggapi reviewer', 'temuan reviewer'],
  'superpowers-using-git-worktrees': ['worktree git', 'worktree terpisah'],
  'grounded-citations': ['rujukan', 'sumber yang bisa dikutip', 'sitasi'],
  'design-review': ['evaluasi desain', 'referensi visual'],
  'computer-use': ['aplikasi desktop', 'klik menu'],
  'superpowers-writing-skills': ['buat skill', 'tulis skill'],
  'superpowers-brainstorming': ['pilihan desain', 'gali kebutuhan'],
  'superpowers-diagnosing-superpowers': ['superpowers gagal aktif', 'workflow superpowers'],
  'simplify-code': ['rapikan kode', 'bersihkan kode'],
};

export function searchAliases(name: string): readonly string[] {
  return Object.hasOwn(aliases, name) ? aliases[name]! : [];
}
