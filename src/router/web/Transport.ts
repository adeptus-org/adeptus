/**
 * How a server's render hands its payload to the page in the HTML itself: the script
 * the payload is in, and the queue a streamed page fills with its late entries. What
 * the payload is (its schemas) is the core's (`core/ServerPayload`); how it travels in
 * a document is the web's, and the server writes it as the web reads it.
 */

/** The id of the payload's script: what `WebRouter.layer({ hydrate })` reads by default. */
export const PAYLOAD_ID = "router-state"

/** Where a page collects the late entries as they arrive, from its first byte on, for
 * the router to take when it starts and after. */
export const LATE_QUEUE = "__effectRouterLate"

/**
 * The first script of a page rendered with late entries: a queue that keeps each one
 * as its script arrives (`take`), with when it arrived (`performance.now()`: what its
 * lifetime counts from), and says when the response has ended (`end`, sent last, or
 * the document's own end if the response was cut). A classic script in line, so it
 * runs at once, before any module; the router's own module then takes what it holds
 * and listens for the rest.
 */
export const lateQueueScript = `(function(){var q=self.${LATE_QUEUE}={items:[],ended:false,listeners:[],` +
  `take:function(s){var t={text:s.previousElementSibling.textContent,at:performance.now()};q.items.push(t);q.listeners.forEach(function(l){l(t)})},` +
  `end:function(){if(q.ended)return;q.ended=true;q.listeners.forEach(function(l){l(null)})}};` +
  `document.addEventListener("DOMContentLoaded",function(){q.end()})})()`
