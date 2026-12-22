import back from "@/assets/intro-letter/back.svg";
import paper from "@/assets/intro-letter/paper.svg";
import pocket from "@/assets/intro-letter/pocket.svg";
import heart from "@/assets/intro-letter/heart.svg";
import pencil from "@/assets/intro-letter/pencil.svg";

export function LetterArt({ writing = false }: { writing?: boolean }) {
  return (
    <div className={writing ? "epi-art epi-writing" : "epi-art"} aria-hidden="true">
      <img src={back} draggable={false} alt="" className="epi-back" />
      <img src={paper} draggable={false} alt="" className="epi-paper" />
      <img src={pocket} draggable={false} alt="" className="epi-pocket" />
      {writing ? (
        <img src={pencil} draggable={false} alt="" className="epi-pencil" />
      ) : (
        <>
          <img src={heart} draggable={false} alt="" className="epi-heart" />
          <svg className="epi-stars" viewBox="0 0 360 266">
            <path
              fill="var(--brand-300)"
              d="M55 32q1 13 11 14-10 1-11 14-1-13-11-14 10-1 11-14M321 132q1 14 11 15-10 1-11 15-1-14-11-15 10-1 11-15"
            />
            <path
              fill="#ffbc5d"
              d="M305 17q1 10 9 11-8 1-9 11-1-10-9-11 8-1 9-11M26 175q1 8 7 9-6 1-7 9-1-8-7-9 6-1 7-9"
            />
          </svg>
        </>
      )}
    </div>
  );
}
