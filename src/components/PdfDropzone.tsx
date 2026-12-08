"use client";

import { useEffect, useId, useRef, useState } from "react";
import { FileUploadIcon } from "./Icons";

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024; // sama dengan MAX_UPLOAD_BYTES default di server

type Props = {
  /** Nama field untuk FormData (form penerbitan). Kosongkan bila file hanya diproses di browser. */
  name?: string;
  /** Dipanggil setiap ada file PDF valid (lewat klik maupun seret-lepas). */
  onFile?: (file: File) => void;
  title?: string;
  hint?: string;
  required?: boolean;
  disabled?: boolean;
  maxBytes?: number;
  /** "large" untuk kartu verifikasi publik, "compact" untuk field di dalam form. */
  size?: "large" | "compact";
};

function formatSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const isPdf = (f: File) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf");

/**
 * Area unggah PDF dengan dukungan seret-lepas (drag and drop) dan klik.
 * Validasi di sini hanya untuk kenyamanan pengguna; server tetap memvalidasi isi PDF.
 */
export function PdfDropzone({
  name,
  onFile,
  title = "Unggah PDF ijazah",
  hint = "Seret file ke sini atau klik untuk memilih.",
  required,
  disabled,
  maxBytes = DEFAULT_MAX_BYTES,
  size = "large",
}: Props) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const zoneRef = useRef<HTMLLabelElement>(null);
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Cegah browser membuka PDF (dan meninggalkan halaman) bila file dilepas di luar area unggah.
  useEffect(() => {
    const block = (e: DragEvent) => {
      if (!zoneRef.current?.contains(e.target as Node)) e.preventDefault();
    };
    window.addEventListener("dragover", block);
    window.addEventListener("drop", block);
    return () => {
      window.removeEventListener("dragover", block);
      window.removeEventListener("drop", block);
    };
  }, []);

  // Ikut kosong bila form induk di-reset (mis. setelah ijazah berhasil diterbitkan).
  useEffect(() => {
    const form = inputRef.current?.form;
    if (!form) return;
    const onReset = () => {
      setFile(null);
      setError(null);
    };
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, []);

  /** true bila file diterima. File yang ditolak tidak pernah dipakai maupun dikirim. */
  function accept(list: FileList | null | undefined, fromDrop: boolean): boolean {
    setError(null);
    if (!list || list.length === 0) return false;
    const reject = (msg: string) => {
      setError(msg);
      return false;
    };
    if (list.length > 1) return reject("Lepaskan satu file PDF saja.");
    const picked = list[0]!;
    if (!isPdf(picked)) return reject("File harus berformat PDF.");
    if (picked.size === 0) return reject("File kosong.");
    if (picked.size > maxBytes) return reject(`Ukuran file melebihi batas ${formatSize(maxBytes)}.`);
    // File hasil seret-lepas dimasukkan ke <input> agar ikut terkirim saat form disubmit.
    if (fromDrop && inputRef.current) {
      const dt = new DataTransfer();
      dt.items.add(picked);
      inputRef.current.files = dt.files;
    }
    setFile(picked);
    onFile?.(picked);
    return true;
  }

  const large = size === "large";
  const stateClass = disabled
    ? "cursor-not-allowed opacity-60"
    : dragging
      ? "border-brand-600 bg-brand-50"
      : error
        ? "border-red-300 hover:border-brand-600"
        : "border-slate-300 hover:border-brand-600";

  return (
    <div className="space-y-2">
      <label
        ref={zoneRef}
        htmlFor={inputId}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed text-center transition-colors focus-within:ring-2 focus-within:ring-brand-100 ${
          large ? "card gap-3" : "gap-1 px-4 py-5"
        } ${stateClass}`}
        onDragEnter={(e) => {
          e.preventDefault();
          if (disabled) return;
          dragDepth.current += 1;
          setDragging(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = disabled ? "none" : "copy";
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          dragDepth.current = 0;
          setDragging(false);
          // File yang ditolak tidak menggantikan pilihan valid sebelumnya.
          if (!disabled) accept(e.dataTransfer.files, true);
        }}
      >
        <FileUploadIcon className={`${large ? "h-10 w-10" : "h-7 w-7"} text-brand-600`} />
        <span className="font-semibold text-brand-900">{dragging ? "Lepaskan file di sini" : title}</span>
        {file ? (
          <span className="max-w-full truncate text-sm text-slate-700" title={file.name}>
            {file.name} <span className="text-slate-500">({formatSize(file.size)})</span>
          </span>
        ) : (
          <span className="text-xs text-slate-500">{hint}</span>
        )}
        {file && !disabled && <span className="text-xs text-brand-700 underline">Ganti file</span>}
        <input
          ref={inputRef}
          id={inputId}
          name={name}
          type="file"
          accept="application/pdf,.pdf"
          className="sr-only"
          required={required}
          disabled={disabled}
          onChange={(e) => {
            // Pilihan lewat klik yang ditolak dikosongkan agar tidak ikut terkirim bersama form.
            if (!accept(e.target.files, false)) {
              e.target.value = "";
              setFile(null);
            }
          }}
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
