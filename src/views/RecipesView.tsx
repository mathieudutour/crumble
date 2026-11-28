import { useState } from "react";
import { AddToPlanSheet } from "../components/AddToPlan";
import { DishThumb } from "../components/DishArt";
import { MealForm } from "../components/MealForm";
import { SwipeRow, type SwipeAction } from "../components/SwipeRow";
import { useUi } from "../components/UiProvider";
import type { Course, Meal } from "../data/types";
import { courseOf } from "../lib/catalogue";
import { typeLabel } from "../lib/format";
import { isInSeason } from "../lib/season";
import { seasonMonthOf } from "../lib/week";
import type { WeeklyChoice } from "../shared/household";
import { useStore } from "../store/StoreProvider";
import { fitsHousehold } from "../store/selectors";

const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

const GROUPS: { course: Course; title: string; add: string; empty: string }[] = [
  { course: "plat", title: "Plats", add: "+ Ajouter un plat", empty: "Aucun plat." },
  {
    course: "entree",
    title: "Entrées",
    add: "+ Ajouter une entrée",
    empty: "Pas encore d’entrée : ajoute celles de la maison.",
  },
  {
    course: "dessert",
    title: "Desserts",
    add: "+ Ajouter un dessert",
    empty: "Pas encore de dessert : ajoute ceux de la maison.",
  },
];

function RecipeRow({ meal }: { meal: Meal }) {
  const { state, dispatch } = useStore();
  const { openRecipe, openSheet, toast } = useUi();
  const { week } = state;
  const choice = state.weeklyChoices[week]?.[meal.id];
  const discarded = state.discarded.includes(meal.id);
  const choose = (next: WeeklyChoice) => {
    dispatch({ type: "setWeeklyChoice", week, id: meal.id, choice: next });
    toast(`${next === "liked" ? "Gardé" : "Passé"} cette semaine · ${meal.name}`, () =>
      dispatch({ type: "setWeeklyChoice", week, id: meal.id, choice: choice ?? null, ifChoice: next }),
    );
  };
  const notes = [
    meal.course ? "" : typeLabel(meal),
    meal.custom ? "de la maison" : "",
    !discarded && choice === "liked" ? "♥ gardé cette semaine" : "",
    !discarded && choice === "passed" ? "passé cette semaine" : "",
    !isInSeason(meal, seasonMonthOf(state.week)) ? "hors saison" : "",
    !fitsHousehold(state, meal) ? "mis de côté par tes réglages" : "",
  ].filter(Boolean);
  const badges = [state.ratings[meal.id] === 1 ? "😋" : "", state.kidsLike[meal.id] ? "🧒" : ""].join("");
  // Main dishes are kept or set aside, as in the cards. Starters and desserts aren't swiped.
  const actions: SwipeAction[] =
    discarded || meal.course || meal.type === "fixed"
      ? []
      : [
          ...(choice === "liked" ? [] : [{ label: "Garder", tone: "accent" as const, run: () => choose("liked") }]),
          ...(choice === "passed" ? [] : [{ label: "Passer", tone: "neutral" as const, run: () => choose("passed") }]),
        ];
  const row = (
    <div className="pick">
      <button className="pick-open" onClick={() => openRecipe(meal.id)}>
        <DishThumb meal={meal} />
        <span className="nm">
          {meal.name} {badges}
          {notes.length > 0 && (
            <>
              <br />
              <span className="note">{notes.join(" · ")}</span>
            </>
          )}
        </span>
      </button>
      {discarded ? (
        <button
          className="pill"
          aria-label={`Réintégrer ${meal.name}`}
          onClick={() => {
            dispatch({ type: "setDiscarded", id: meal.id, value: false });
            toast(`Réintégré · ${meal.name}`, () => dispatch({ type: "setDiscarded", id: meal.id, value: true }));
          }}
        >
          Réintégrer
        </button>
      ) : (
        <button
          className="round small add-to-plan"
          aria-label={`Ajouter ${meal.name} au planning`}
          onClick={() => openSheet((close) => <AddToPlanSheet mealId={meal.id} onClose={close} />)}
        >
          +
        </button>
      )}
    </div>
  );
  return actions.length ? <SwipeRow actions={actions}>{row}</SwipeRow> : row;
}

/** Every recipe, the household's own included, by course, with the ones set aside last. */
export function RecipesView() {
  const { state, catalogue, dispatch } = useStore();
  const { openSheet } = useUi();
  const [query, setQuery] = useState("");
  const [resetWeek, setResetWeek] = useState<string | null>(null);
  const confirmReset = resetWeek === state.week;
  const words = normalize(query).split(/\s+/).filter(Boolean);
  const recipes = catalogue.all
    .filter((m) => {
      const text = normalize([m.name, ...m.ingredients.map(([name]) => name)].join(" "));
      return words.every((w) => text.includes(w));
    })
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
  const discarded = recipes.filter((m) => state.discarded.includes(m.id));

  return (
    <>
      <input
        className="field recipe-search"
        type="search"
        placeholder="Chercher une recette ou un ingrédient"
        aria-label="Chercher une recette"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {GROUPS.map(({ course, title, add, empty }) => {
        const meals = recipes.filter((m) => courseOf(m) === course && !state.discarded.includes(m.id));
        if (words.length && !meals.length) return null;
        return (
          <section key={course} className="recipe-group">
            <h2 className="section-title">
              {title} ({meals.length})
            </h2>
            {meals.length ? (
              meals.map((meal) => <RecipeRow key={meal.id} meal={meal} />)
            ) : (
              <p className="note">{empty}</p>
            )}
            {!words.length && (
              <button
                className="cta ghost"
                onClick={() => openSheet((close) => <MealForm course={course} onClose={close} />)}
              >
                {add}
              </button>
            )}
          </section>
        );
      })}
      {(discarded.length > 0 || !words.length) && (
        <section className="recipe-group">
          <h2 className="section-title">Écartés définitivement ({discarded.length})</h2>
          {discarded.length ? (
            discarded.map((meal) => <RecipeRow key={meal.id} meal={meal} />)
          ) : (
            <p className="note">Aucun plat écarté définitivement.</p>
          )}
        </section>
      )}
      {words.length > 0 && !recipes.length && <p className="note spaced">Aucune recette ne correspond.</p>}

      {!words.length && (
        <button
          className={`cta ghost reset${confirmReset ? " armed" : ""}`}
          onClick={() => {
            if (!confirmReset) return setResetWeek(state.week);
            dispatch({ type: "resetWeeklyChoices", week: state.week });
            setResetWeek(null);
          }}
          onBlur={() => setResetWeek(null)}
        >
          {confirmReset ? "Confirmer la remise à zéro" : "Recommencer les choix de la semaine"}
        </button>
      )}
    </>
  );
}
