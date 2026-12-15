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
export const LATE_QUEUE = "__adeptusLate"

/**
 * The first script of a page rendered with late entries: a queue that keeps each one
 * as its script arrives (`take`), with when it arrived (`performance.now()`: what its
 * lifetime counts from), and says when the response has ended (`end`, sent last, or
 * the document's own end if the response was cut). A classic script in line, so it
 * runs at once, before any module; the router's own module then takes what it holds
 * and listens for the rest. When the router claims a POST during parsing, the
 * browser can stop consuming the document without dispatching DOMContentLoaded.
 */
export const lateQueueScript =
  `(function(){var nav=self.navigation,q=self.${LATE_QUEUE}={items:[],ended:false,listeners:[],` +
  `take:function(s){var t={text:s.previousElementSibling.textContent,at:performance.now()};q.items.push(t);q.listeners.forEach(function(l){l(t)})},` +
  `end:function(){if(q.ended)return;q.ended=true;if(nav)nav.removeEventListener("navigate",onNavigate);q.listeners.forEach(function(l){l(null)})}};` +
  // The navigation listener for the router runs after the inline bootstrap.
  `function onNavigate(e){if(e.formData&&e.canIntercept&&!e.destination.sameDocument&&e.downloadRequest==null)` +
  `setTimeout(function(){if(e.defaultPrevented)q.end()},0)}if(nav)nav.addEventListener("navigate",onNavigate);` +
  `document.addEventListener("DOMContentLoaded",q.end);` +
  `document.addEventListener("readystatechange",function(){if(document.readyState==="complete")q.end()})})()`

/**
 * The page's own part of streamed regions: puts a late `<template data-router-patch>`
 * in the region it names, if that region is still loading in the render that wrote it.
 * It reads only marks left by this render: a region mounted since has no server
 * render id, even when the user visits the same address again in the same document.
 */
export const patchQueueScript = `(function(bootstrap){self.${LATE_QUEUE}.patch=function(t){
  var payload=bootstrap.nextElementSibling;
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
}})(document.currentScript)`

/** Parser-time commands for a streamed document. Each refers to its immediately
 * preceding element, so the server need never interpolate a value into JS. */
export const takeEntryScript = `self.${LATE_QUEUE}.take(document.currentScript)`
export const applyPatchScript = `self.${LATE_QUEUE}.patch(document.currentScript.previousElementSibling)`
export const endQueueScript = `self.${LATE_QUEUE}.end()`
