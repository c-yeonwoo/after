/**
 * 프로필 사진 업로드·표시.
 *
 * 예전에는 FileReader.readAsDataURL 로 base64 를 만들어 profiles.photo_url 에
 * 그대로 넣었다(진단 UX-3). 4MB 사진이 5.4MB 문자열이 되어 그 행을 읽는 모든
 * 쿼리에 딸려 나왔고, 여성의 후보 조회는 권역 남성 전원을 읽으므로 인원수만큼
 * 곱해졌다. 이제 Storage 에 올리고 행에는 경로만 남긴다.
 *
 * 버킷은 비공개다 — 사진은 소개가 열린 상대에게만 보여야 하고, 공개 버킷이면
 * URL 을 아는 누구나 소개를 넘긴 뒤에도 영구히 볼 수 있다.
 */
import { useEffect, useState } from "react";

import { supabase } from "@/lib/supabase";

const BUCKET = "profile-photos";

/** 장변 상한. 화면에서 쓰는 최대 크기(4:5 카드)의 2배 남짓이면 충분하다. */
const MAX_EDGE = 1080;
const QUALITY = 0.82;

/**
 * 업로드 전에 브라우저에서 줄인다. 원본을 그대로 올리면 상한(2MB)에 걸려
 * "왜 안 되는지" 사용자가 알 수 없는 실패가 난다.
 */
async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("이미지를 처리할 수 없습니다.");
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/webp", QUALITY),
  );
  if (!blob) throw new Error("이미지를 변환할 수 없습니다.");
  return blob;
}

/**
 * 내 폴더의 파일 경로 전부. 경로 첫 칸이 소유자라 폴더 하나가 곧 한 사람이다.
 *
 * 실패해도 던지지 않고 빈 배열을 준다 — 호출부(탈퇴·교체)는 둘 다 "지울 수
 * 있으면 지운다" 가 목적이고, 파일 목록을 못 읽었다고 탈퇴를 막을 수는 없다.
 */
async function myPhotoPaths(uid: string): Promise<string[]> {
  const { data, error } = await supabase.storage.from(BUCKET).list(uid, { limit: 100 });
  if (error || !data) return [];
  return data.map((o) => `${uid}/${o.name}`);
}

/**
 * 내 사진 파일을 **전부** 지운다. 탈퇴 경로가 쓴다.
 *
 * 왜 SQL 이 아니라 여기인가: storage.objects 행을 지워도 백엔드의 파일 자체는
 * 남는다. 진짜 삭제는 Storage API 를 통해야 하고, 탈퇴는 본인이 로그인한
 * 상태에서 시작하므로 자기 photos_delete_own 정책으로 직접 지우는 것이 가장
 * 확실하다. Edge Function 경유는 운영 시크릿(Vault)에 의존해 조용히 실패한다.
 */
export async function deleteMyPhotos(): Promise<void> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) return;
  const paths = await myPhotoPaths(session.user.id);
  if (paths.length === 0) return;
  await supabase.storage.from(BUCKET).remove(paths);
}

/**
 * 업로드하고 저장할 **경로**를 돌려준다. 행에는 이 경로만 들어간다.
 *
 * 사진이 여러 장(s53)이라 올릴 때 다른 파일을 지우지 않는다. 예전에는 한 장뿐이라
 * 업로드 직후 폴더의 나머지를 지웠다 — 지금 그러면 방금 올린 두 번째 사진이 첫
 * 번째를 지운다. 안 쓰는 파일은 묶음을 저장한 뒤 pruneMyPhotos 가 치운다.
 */
export async function uploadProfilePhoto(file: File): Promise<string> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error("로그인이 필요합니다.");

  const blob = await shrink(file);
  // 경로 첫 폴더가 소유자여야 한다 — Storage 정책이 그걸로 판정한다.
  const path = `${session.user.id}/${crypto.randomUUID()}.webp`;

  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, {
    contentType: "image/webp",
    upsert: false,
  });
  if (error) throw error;
  return path;
}

/**
 * 저장한 묶음에 없는 내 사진 파일을 지운다.
 *
 * 파일명에 uuid 를 쓰므로 바꾼 사진은 새 파일이 된다. 치우지 않으면 사람이 사진을
 * 바꿀 때마다 **지난 얼굴이 버킷에 영구히 쌓인다** — 화면에는 안 보이고 삭제 경로도
 * 없는, 가장 방어하기 어려운 종류의 잔존이다. 묶음을 **저장한 뒤에** 부른다. 순서가
 * 반대면 저장이 실패했을 때 행이 가리키는 파일이 사라진다.
 */
export async function pruneMyPhotos(keep: string[]): Promise<void> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) return;
  const stale = (await myPhotoPaths(session.user.id)).filter((p) => !keep.includes(p));
  if (stale.length > 0) await supabase.storage.from(BUCKET).remove(stale);
}

/** Allow local previews and legacy inline images, never request an arbitrary third-party host. */
export async function photoUrl(pathOrUrl: string | null | undefined): Promise<string | null> {
  if (!pathOrUrl) return null;
  if (/^data:image\/(?:jpeg|png|gif|webp|avif|svg\+xml)[;,]/i.test(pathOrUrl)) return pathOrUrl;
  if (/^(?:[a-z][a-z0-9+.-]*:|[\\/])/i.test(pathOrUrl)) {
    try {
      const url = new URL(pathOrUrl, location.origin);
      if (url.origin === location.origin && ["blob:", "https:", "http:"].includes(url.protocol))
        return url.href;
      if (
        url.origin === new URL(import.meta.env.VITE_SUPABASE_URL).origin &&
        url.pathname.startsWith("/storage/v1/object/sign/profile-photos/")
      )
        return url.href;
    } catch {
      return null;
    }
    return null;
  }

  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(pathOrUrl, 5 * 60);
  return error ? null : data.signedUrl;
}

export function usePhotoUrl(pathOrUrl: string | null | undefined): string | null {
  const [result, setResult] = useState<{ path: string; url: string | null } | null>(null);
  useEffect(() => {
    let active = true;
    if (!pathOrUrl) {
      setResult(null);
      return;
    }
    void photoUrl(pathOrUrl)
      .catch(() => null)
      .then((url) => {
        if (active) setResult({ path: pathOrUrl, url });
      });
    return () => {
      active = false;
    };
  }, [pathOrUrl]);
  return result && result.path === pathOrUrl ? result.url : null;
}
