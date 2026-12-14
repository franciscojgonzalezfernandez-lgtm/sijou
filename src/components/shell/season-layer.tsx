import { Breeze } from "@/components/breeze/breeze";
import { getSeason } from "@/lib/season";

/** The season's animation behind the page, or nothing when the admin turned it off (F-028 CA-5). */
export async function SeasonLayer() {
  const season = await getSeason();
  return season && <Breeze season={season} />;
}
