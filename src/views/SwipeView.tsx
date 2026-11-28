import { useCallback, useEffect, useRef } from "react";
import { Counts } from "../components/Counts";
import { EmptyState } from "../components/EmptyState";
import { flyOut, SwipeCard } from "../components/SwipeCard";
import { useUi } from "../components/UiProvider";
import { WeekNav } from "../components/WeekNav";
import { plural } from "../lib/format";
import { addDays, mondayOf } from "../lib/week";
import { useStore } from "../store/StoreProvider";
import { counts, isAvailable, isReady, remainingIds, required } from "../store/selectors";
import { popUndo } from "../store/swipes";

/** Matches the fly-out transition so the deck updates once the card has left. */
const FLY_OUT_MS = 300;


export function SwipeView({ onPlan }: { onPlan: () => void }) {
  const { state, catalogue, dispatch, buildPlan } = useStore();
  const { openRecipe, toast } = useUi();
  const remaining = remainingIds(state, catalogue);
  const topId = remaining[0];
  const topCard = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  const { week } = state;
  const thisMonday = mondayOf(new Date());
  const hasPlan = !!state.plans[week];
  const hasPassed = Object.entries(state.weeklyChoices[week] ?? {}).some(
    ([id, choice]) => choice === "passed" && isAvailable(state, catalogue.get(id)),
  );

  const ready = isReady(state, catalogue);
  const previous = useRef({ week, ready });
  useEffect(() => {
    if (ready && previous.current.week === week && !previous.current.ready) {
      toast("Assez de plats pour un planning ✨");
    }
    previous.current = { week, ready };
  }, [week, ready, toast]);

  const decide = useCallback(
    (liked: boolean, dy = 0) => {
      const card = topCard.current;
      if (busy.current || !card || !topId) return;
      busy.current = true;
      flyOut(card, liked, dy);
      setTimeout(() => {
        dispatch({ type: "swipe", week, id: topId, choice: liked ? "liked" : "passed" });
        busy.current = false;
      }, FLY_OUT_MS);
    },
    [dispatch, topId, week],
  );

  const discard = () => {
    if (busy.current || !topId) return;
    const meal = catalogue.get(topId)!;
    dispatch({ type: "setDiscarded", id: topId, value: true });
    toast(`${meal.name} écarté définitivement`, () => dispatch({ type: "setDiscarded", id: topId, value: false }));
  };

  // Arrow keys swipe on desktop, unless a sheet or the cooking mode is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector(".sheet-bg, .cook-mode")) return;
      if (e.key === "ArrowRight") decide(true);
      else if (e.key === "ArrowLeft") decide(false);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [decide]);

  const have = counts(state, catalogue);
  const need = required(state, catalogue);
  const missing = [
    need.dinners > have.dinners ? plural(need.dinners - have.dinners, "dîner") : "",
    need.lunches > have.lunches ? plural(need.lunches - have.lunches, "midi") : "",
  ].filter(Boolean);

  return (
    <>
      <WeekNav
        week={week}
        min={thisMonday}
        max={addDays(thisMonday, 7)}
        onChange={(week) => dispatch({ type: "setWeek", week })}
      />
      <Counts />
      <div className="deck" key={week}>
        {topId ? (
          remaining
            .slice(0, 3)
            .reverse()
            .map((id, index, shown) => {
              const depth = shown.length - 1 - index;
              const meal = catalogue.get(id)!;
              return (
                <SwipeCard
                  key={id}
                  meal={meal}
                  depth={depth}
                  ref={depth === 0 ? topCard : undefined}
                  onTap={() => openRecipe(id)}
                  onSwipe={decide}
                />
              );
            })
        ) : (
          <EmptyState scene="deck-done" icon="🍽" title="Tu as tout vu !">
            {hasPassed && (
              <button className="cta ghost inline" onClick={() => dispatch({ type: "reviewPassed", week })}>
                Revoir les plats passés cette semaine
              </button>
            )}
          </EmptyState>
        )}
      </div>
      <div className="actions">
        <button
          className="round small"
          onClick={() => dispatch({ type: "undo" })}
          disabled={!popUndo(state.swipes, state).undo}
          aria-label="Annuler"
          title="Annuler"
        >
          ↶
        </button>
        <button
          className="round no"
          onClick={() => decide(false)}
          disabled={!topId}
          aria-label="Passer cette semaine"
          title="Passer cette semaine (←)"
        >
          ✕
        </button>
        <button
          className="round yes"
          onClick={() => decide(true)}
          disabled={!topId}
          aria-label="Garder"
          title="Garder pour cette semaine (→)"
        >
          ♥
        </button>
      </div>
      {topId && (
        <button className="deck-discard" onClick={discard}>
          Écarter définitivement
        </button>
      )}
      {hasPlan ? (
        <button className="cta" onClick={onPlan}>
          Voir mon planning →
        </button>
      ) : (
        <button
          className="cta"
          disabled={!ready}
          onClick={() => {
            buildPlan();
            onPlan();
          }}
        >
          {ready ? "Créer mon planning ✨" : `Encore ${missing.join(" et ")} à choisir`}
        </button>
      )}
    </>
  );
}
