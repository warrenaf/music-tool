import type { ReactNode } from "react";

function Turntable({side}: {side: "left" | "right"}) {
  return <div className={"turntable " + side} aria-hidden="true">
    <div className="deck-grille" />
    <div className="mechanism"><div className="platter">
      <div className="vinyl"><div className="record-label"><i /></div></div>
      <div className="record-sheen" /><div className="spindle" />
    </div>
    <div className="tonearm"><i /></div></div>
    <div className="deck-meter"><i /><i /><i /><i /><i /></div>
  </div>;
}

export default function Console({children}: {children: ReactNode}) {
  return <div className="console">
    <Turntable side="left" />
    <div className="mixer">{children}</div>
    <Turntable side="right" />
  </div>;
}
