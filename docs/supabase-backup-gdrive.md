# Supabase → Google Drive backup (gratis)

Backup otomatis project Supabase Singapore (`xivhtjwylpitulecylrh`) ke Google Drive pribadi **kebabs.choice@gmail.com** (~25–45 MB/bulan egress) memakai:

- koneksi **Postgres langsung** (`SUPABASE_DB_URL`)
- kolom eksplisit (tanpa `outlet_maintenance_messages.photo_data_url`)
- file **gzip + AES-256-GCM** (`.enc`)
- unggah **rclone** OAuth (bukan Service Account)

## 1. Pasang rclone (Windows)

Unduh dari [rclone.org](https://rclone.org/downloads/) lalu di PowerShell:

```powershell
rclone config
```

Pilih:

1. `n` — remote baru, nama: **gdrive**
2. Storage: **Google Drive**
3. OAuth client: default (Enter)
4. Scope: **drive** (akses penuh Drive pribadi)
5. Login browser → akun **kebabs.choice@gmail.com**

## 2. Hasilkan `RCLONE_GDRIVE_CONF_B64`

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$env:USERPROFILE\.config\rclone\rclone.conf"))
```

Salin output satu baris ke GitHub Secret `RCLONE_GDRIVE_CONF_B64`.

## 3. Kunci enkripsi

Generate 32 byte acak (base64):

```powershell
$bytes = New-Object byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
[Convert]::ToBase64String($bytes)
```

Simpan sebagai `BACKUP_ENCRYPTION_KEY` (lokal + GitHub Secret). **Tanpa kunci ini backup tidak bisa dibuka.**

## 4. Connection string database

Di Supabase Dashboard → Project Settings → Database → **Connection string** (URI, mode Session atau Transaction, user `postgres`).

Format:

```
postgresql://postgres.[ref]:[PASSWORD]@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres
```

Gunakan secret `SUPABASE_DB_URL` di GitHub (jangan commit ke repo).

## 5. Jalankan lokal

```powershell
$env:SUPABASE_DB_URL = "postgresql://..."
$env:BACKUP_ENCRYPTION_KEY = "..."
node scripts/backup-supabase-gdrive.mjs --incremental
node scripts/backup-supabase-gdrive.mjs --full
```

Dry-run tanpa DB:

```powershell
$env:BACKUP_ENCRYPTION_KEY = "..."
node scripts/backup-supabase-gdrive.mjs --dry-run
```

Restore / dekripsi:

```powershell
$env:BACKUP_ENCRYPTION_KEY = "..."
node scripts/restore-backup-local.mjs .\backup-full-....enc --out restored.json
```

## 6. GitHub Actions

Workflow: `.github/workflows/supabase-backup-gdrive.yml`

| Jadwal (UTC) | WIB | Mode |
|--------------|-----|------|
| `0 19 * * *` | 02:00 | incremental |
| `30 19 * * 6` | Minggu 02:30 | full |

Folder Drive: `KebabsChoicePOS-Backups/daily/` dan `.../weekly/`.

Retensi: harian 30 hari, mingguan 12 minggu.

Manual: tab Actions → **Supabase backup to Google Drive** → **Run workflow**.

## Secrets GitHub (wajib)

Lihat daftar di bagian akhir implementasi / PR — tiga secret berikut.