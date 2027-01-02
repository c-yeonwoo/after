import { HUBS } from "@/lib/brand";
import { CAPITAL_AREAS, SEOUL_AREAS } from "@/lib/meetingAreas";
import { Chip } from "./Chip";

export function MeetingAreaPicker({
  primary,
  areas,
  onChange,
  disabled = false,
  openIds,
}: {
  primary: string;
  areas: string[];
  onChange: (primary: string, areas: string[]) => void;
  disabled?: boolean;
  /** 회원 화면(가입·환경설정)에서 넘긴다. 새로 고를 수 있는 지역을 이 권역으로 좁힌다.
   * 운영자 화면은 넘기지 않아 전국 목록을 쓴다. */
  openIds?: readonly string[];
}) {
  // 이미 다른 지역을 골라 둔 가입 중 회원의 값이 빈칸으로 바뀌지 않게 현재 값은 남긴다.
  const primaryOptions = openIds
    ? HUBS.filter((area) => openIds.includes(area.id) || area.id === primary)
    : HUBS;
  const extraOptions = HUBS.filter(
    (area) => !areas.includes(area.id) && (!openIds || openIds.includes(area.id)),
  );
  return (
    <fieldset disabled={disabled} className="space-y-5">
      <div>
        <label htmlFor="meeting-primary-area" className="text-sm font-semibold">
          가장 편한 지역
        </label>
        <select
          id="meeting-primary-area"
          className="mt-2 h-12 w-full rounded-field bg-muted px-3 text-base focus-visible:outline-2 focus-visible:outline-ring"
          value={primary}
          onChange={(event) => {
            const value = event.target.value;
            onChange(value, [...new Set([value, ...areas])]);
          }}
        >
          <option value="" disabled>
            지역을 골라 주세요
          </option>
          {primaryOptions.map((area) => (
            <option key={area.id} value={area.id}>
              {area.label}
            </option>
          ))}
        </select>
        {openIds ? (
          <p className="mt-2 text-sm text-muted-foreground">
            지금은{" "}
            {HUBS.filter((area) => openIds.includes(area.id))
              .map((area) => area.label)
              .join("과 ")}
            에서 먼저 시작해요. 다른 지역은 아직 열리지 않았어요.
          </p>
        ) : null}
      </div>
      {primary ? (
        <div>
          <p className="text-sm font-semibold">
            이곳에서도 만날 수 있어요{" "}
            <span className="font-normal text-muted-foreground">(선택)</span>
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            선택한 지역이 겹치는 분을 소개해요. 가장 편한 지역을 우선해요.
          </p>
          {!openIds &&
            CAPITAL_AREAS.includes(primary) &&
            !SEOUL_AREAS.every((id) => areas.includes(id)) && (
              <button
                type="button"
                className="pressable mt-2 min-h-11 text-sm font-semibold text-primary-strong"
                onClick={() => onChange(primary, [...new Set([...areas, ...SEOUL_AREAS])])}
              >
                서울 전역 추가
              </button>
            )}
          {!openIds && CAPITAL_AREAS.includes(primary) ? (
            <label className="mt-3 flex min-h-11 items-center gap-3 text-sm">
              <input
                type="checkbox"
                className="size-5 accent-foreground"
                checked={CAPITAL_AREAS.every((id) => areas.includes(id))}
                onChange={(event) =>
                  onChange(
                    primary,
                    event.target.checked
                      ? [...new Set([...areas, ...CAPITAL_AREAS])]
                      : areas.filter((id) => id === primary || !CAPITAL_AREAS.includes(id)),
                  )
                }
              />
              서울·경기·인천 모두 괜찮아요
            </label>
          ) : null}
          {extraOptions.length ? (
            <>
              <label className="mt-3 block text-sm" htmlFor="meeting-extra-area">
                다른 지역 추가
              </label>
              <select
                id="meeting-extra-area"
                value=""
                className="mt-2 h-12 w-full rounded-field bg-muted px-3 text-base focus-visible:outline-2 focus-visible:outline-ring"
                onChange={(event) => {
                  if (event.target.value) onChange(primary, [...areas, event.target.value]);
                }}
              >
                <option value="">원하는 지역을 더 골라 주세요</option>
                {extraOptions.map((area) => (
                  <option key={area.id} value={area.id}>
                    {area.label}
                  </option>
                ))}
              </select>
            </>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="추가 만남 지역">
            {HUBS.filter((area) => area.id !== primary && areas.includes(area.id)).map((area) => (
              <Chip
                key={area.id}
                selected
                onClick={() =>
                  onChange(
                    primary,
                    areas.filter((id) => id !== area.id),
                  )
                }
              >
                {area.label} 해제
              </Chip>
            ))}
          </div>
        </div>
      ) : null}
    </fieldset>
  );
}
