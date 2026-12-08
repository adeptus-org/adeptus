import { LATE_QUEUE, PAYLOAD_ID, lateQueueScript } from "../web/Transport"

const VIEW = "<!--router-view-->"
const TAIL = "<!--router-tail-->"

export interface DocumentParts {
  readonly first: string
  readonly last: string
}

/** Explicit insertion points let the application keep its complete, already transformed HTML. */
export function splitShell(template: string) {
  const view = template.indexOf(VIEW)
  const tail = template.indexOf(TAIL)
  if (view < 0 && tail < 0) return undefined
  if (view < 0 || tail < view || template.lastIndexOf(VIEW) !== view || template.lastIndexOf(TAIL) !== tail) {
    throw new Error("The SSR shell needs one <!--router-view--> followed by one <!--router-tail-->")
  }
  const before = template.slice(0, view)
  const after = template.slice(view + VIEW.length, tail)
  const last = template.slice(tail + TAIL.length)
  return (html: string, payload: string, pending: boolean, patches = false): DocumentParts => ({
    first: before + html + after + (pending ? `<script>${patches ? lateQueueScript + ";" + patchQueueScript : lateQueueScript}</script>` : "") +
      `<script type="application/json" id="${PAYLOAD_ID}">${payload}</script>`,
    last,
  })
}

// Reads only markers left by this render. A freshly mounted region has no server
// render id, even when the user visits the same address again in the same document.
const patchQueueScript = `self.${LATE_QUEUE}.patch=function(t){
  var payload=document.getElementById("${PAYLOAD_ID}");
  if(!payload)return;
  var page=JSON.parse(payload.textContent);
  if(page.render===t.dataset.routerRender && page.href.split("#")[0]===location.pathname+location.search){
    for(var node of document.querySelectorAll("[data-router-region]")){
      if(node.dataset.routerRender===page.render && node.dataset.routerRegion===t.dataset.routerPatch && node.dataset.routerState==="Loading"){
        node.replaceChildren(t.content);
        node.dataset.routerState=t.dataset.routerState;
        node.dataset.state=t.dataset.routerState;
        break;
      }
    }
  }
  t.remove();
}`
