-- 새 enum 값은 추가한 트랜잭션 안에서 쓸 수 없다. 사용하는 쪽은 다음 파일이다.
alter type public.notification_kind add value if not exists 'meeting_cancelled';
alter type public.notification_kind add value if not exists 'photo_approved';
alter type public.notification_kind add value if not exists 'photo_rejected';
