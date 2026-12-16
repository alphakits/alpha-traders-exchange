import { calendarPollers } from "../../src/lib/intelligence/calendar";
import { marketPollers,marketStreams } from "../../src/lib/intelligence/markets";
import { chainPollers,chainStreams } from "../../src/lib/intelligence/chain";
import { newsPollers } from "../../src/lib/intelligence/news";

export function sources(){
  return {
    pollers:[...marketPollers(),...newsPollers(),...calendarPollers(),...chainPollers()],
    streams:[...marketStreams(),...chainStreams()]
  };
}
