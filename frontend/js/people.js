/* The same three friends in every scene.
 * Geometry never changes; only clothing colours/layers change through CSS variables
 * set by body[data-scene] (see css/style.css). Animated parts are wrapped in
 * translated groups so each CSS rotation/scale pivots around its own local (0,0).
 */
(function () {
  const FRIENDS = [
    { id: "a", name: "Arjun", x: 560, skin: "#a86b47", skinShade: "#8e5638", hair: "#1b1411",
      pants: "#2e3b55", shoes: "#ecebe6", style: "quiff", pose: "mug" },
    { id: "b", name: "Meera", x: 800, skin: "#c48a62", skinShade: "#a8704b", hair: "#241814",
      pants: "#4a3140", shoes: "#b07a4f", style: "long", pose: "gesture" },
    { id: "c", name: "Rohan", x: 1040, skin: "#8f5a3c", skinShade: "#76472d", hair: "#15100d",
      pants: "#57534e", shoes: "#232323", style: "undercut", pose: "rest" },
  ];

  const TORSO = "M-75,-235 Q-80,-256 -50,-259 L50,-259 Q80,-256 75,-235 L64,-70 Q0,-60 -64,-70 Z";

  function hairBack(f) {
    if (f.style !== "long") return "";
    return `<path fill="${f.hair}" d="M-46,-330 Q-54,-386 0,-386 Q54,-386 48,-330 Q62,-290 54,-250 Q64,-218 46,-196 Q30,-206 30,-238 L-30,-238 Q-30,-206 -46,-196 Q-64,-218 -54,-250 Q-62,-290 -46,-330Z"/>`;
  }

  function hairFront(f) {
    switch (f.style) {
      case "quiff":
        return `
          <path fill="${f.hair}" d="M-41,-318 Q-47,-362 -22,-378 Q0,-392 26,-384 Q47,-372 44,-340 Q43,-326 40,-316 Q35,-340 22,-352 Q4,-346 -12,-352 Q-30,-346 -36,-330 Z"/>
          <path fill="${f.hair}" d="M-20,-372 Q4,-408 42,-386 Q22,-388 6,-376Z"/>
          <path fill="${f.hair}" opacity=".32" d="M-38,-314 Q-32,-280 0,-274 Q32,-280 38,-314 Q30,-294 0,-290 Q-30,-294 -38,-314Z"/>
          <path fill="${f.hair}" opacity=".55" d="M-12,-300 Q0,-304 12,-300 Q0,-297 -12,-300Z"/>`;
      case "long":
        return `
          <path fill="${f.hair}" d="M-43,-318 Q-46,-372 -4,-380 Q42,-382 47,-330 Q46,-310 43,-294 Q36,-342 14,-354 Q-2,-358 -12,-346 Q-28,-334 -36,-316 Q-39,-302 -43,-292Z"/>
          <circle cx="-41" cy="-303" r="4" fill="#e2b650"/><circle cx="41" cy="-303" r="4" fill="#e2b650"/>`;
      default: // undercut, swept right
        return `
          <path fill="${f.hair}" opacity=".55" d="M-41,-320 Q-44,-345 -36,-352 L-36,-318Z M41,-320 Q44,-345 36,-352 L36,-318Z"/>
          <path fill="${f.hair}" d="M-38,-338 Q-40,-368 -12,-382 Q16,-394 38,-376 Q50,-360 44,-336 Q38,-350 26,-354 Q0,-362 -24,-350 Q-34,-346 -38,-338Z"/>
          <path fill="${f.hair}" d="M-32,-362 Q8,-400 54,-354 Q32,-364 12,-358 Q-10,-354 -32,-362Z"/>`;
    }
  }

  function face(f) {
    const glasses = f.style === "undercut" ? `
      <g fill="rgba(255,255,255,.10)" stroke="#161616" stroke-width="2.6">
        <rect x="-28" y="-336" width="22" height="17" rx="6"/><rect x="6" y="-336" width="22" height="17" rx="6"/>
        <path d="M-6,-329 Q0,-332 6,-329 M-28,-330 L-39,-326 M28,-330 L39,-326" fill="none"/>
      </g>` : "";
    const blush = f.style === "long" ? `<ellipse cx="-22" cy="-306" rx="7" ry="4" fill="#e07a6a" opacity=".25"/><ellipse cx="22" cy="-306" rx="7" ry="4" fill="#e07a6a" opacity=".25"/>` : "";
    const lash = f.style === "long" ? `<path d="M-20,-331 L-23,-334 M20,-331 L23,-334" stroke="#1a1010" stroke-width="2"/>` : "";
    return `
      <ellipse cx="-40" cy="-320" rx="7" ry="11" fill="${f.skinShade}"/>
      <ellipse cx="40" cy="-320" rx="7" ry="11" fill="${f.skinShade}"/>
      <ellipse cx="0" cy="-325" rx="40" ry="48" fill="${f.skin}"/>
      ${blush}
      <path d="M-25,-343 Q-15,-349 -5,-343 M5,-343 Q15,-349 25,-343" stroke="#1d1411" stroke-width="${f.style === "long" ? 2.6 : 3.6}" stroke-linecap="round" fill="none"/>
      <g transform="translate(0 -327)"><g class="eyes"><g transform="translate(0 327)">
        <g class="gaze">
          <ellipse cx="-15" cy="-327" rx="4.3" ry="5.2" fill="#1a1010"/>
          <ellipse cx="15" cy="-327" rx="4.3" ry="5.2" fill="#1a1010"/>
          <circle cx="-13.5" cy="-329" r="1.4" fill="#fff" opacity=".8"/><circle cx="16.5" cy="-329" r="1.4" fill="#fff" opacity=".8"/>
        </g>
        ${lash}
      </g></g></g>
      <path d="M-1,-322 Q-6,-307 0,-304 Q4,-304 6,-307" stroke="${f.skinShade}" stroke-width="2.4" fill="none" stroke-linecap="round"/>
      <path class="mouth-closed" d="M-11,-293 Q0,-285 11,-293" stroke="#5a2a22" stroke-width="3" fill="none" stroke-linecap="round"/>
      <g transform="translate(0 -291)"><g class="mouth-open"><g class="flap">
        <path d="M-10,-3 Q0,-5 10,-3 Q8,9 0,9 Q-8,9 -10,-3Z" fill="#4a1d1a"/>
        <path d="M-7,-2 Q0,-3 7,-2 L7,1 L-7,1Z" fill="#f4efe8"/>
      </g></g></g>
      ${glasses}`;
  }

  function arm(f, side) {
    const s = side === "L" ? -1 : 1;
    const sleeve = `style="stroke:var(--${f.id}-sleeve, var(--${f.id}-top))"`;
    const fore = `style="stroke:var(--${f.id}-fore)"`;
    const shoulder = [68 * s, -236];
    if (f.pose === "mug" && side === "R") {
      return `
        <path d="M${shoulder} L86,-150" ${sleeve} stroke-width="30" stroke-linecap="round" fill="none"/>
        <path d="M86,-150 L46,-196" ${fore} stroke-width="25" stroke-linecap="round" fill="none"/>
        <g transform="translate(26 -224)">
          <rect x="0" y="0" width="28" height="30" rx="5" fill="#f0c64a"/>
          <path d="M28,7 Q38,7 38,15 Q38,23 28,23" fill="none" stroke="#f0c64a" stroke-width="4"/>
          <ellipse cx="14" cy="3" rx="12" ry="3.5" fill="#5a3825"/>
          <g class="steam held"><path d="M8,-6 q-6,-10 0,-20 q6,-10 0,-20"/><path d="M19,-6 q6,-10 0,-20 q-6,-10 0,-20"/></g>
        </g>
        <circle cx="46" cy="-196" r="12" fill="${f.skin}"/>`;
    }
    if (f.pose === "gesture" && side === "L") {
      return `
        <path d="M${shoulder} L-92,-158" ${sleeve} stroke-width="30" stroke-linecap="round" fill="none"/>
        <g transform="translate(-92 -158)"><g class="wave">
          <path d="M0,0 L18,-64" ${fore} stroke-width="24" stroke-linecap="round" fill="none"/>
          <ellipse cx="21" cy="-76" rx="11" ry="13" fill="${f.skin}"/>
          <path d="M16,-86 L14,-96 M22,-88 L22,-99 M28,-86 L30,-95" stroke="${f.skin}" stroke-width="5" stroke-linecap="round"/>
        </g></g>`;
    }
    const elbow = [90 * s, -148];
    const hand = [40 * s, -44];
    return `
      <path d="M${shoulder} L${elbow}" ${sleeve} stroke-width="30" stroke-linecap="round" fill="none"/>
      <path d="M${elbow} L${hand}" ${fore} stroke-width="25" stroke-linecap="round" fill="none"/>
      <circle cx="${hand[0]}" cy="${hand[1]}" r="12.5" fill="${f.skin}"/>`;
  }

  function upperBody(f) {
    const id = f.id;
    return `
    <g class="person p-${id}" transform="translate(${f.x} 640)">
      <g class="jolt"><g class="body">
        ${hairBack(f)}
        <path class="hood" style="fill:var(--${id}-top)" d="M-64,-246 Q-58,-292 0,-296 Q58,-292 64,-246 Q30,-262 0,-262 Q-30,-262 -64,-246Z"/>
        <rect x="-15" y="-296" width="30" height="46" fill="${f.skinShade}"/>
        <path d="${TORSO}" style="fill:var(--${id}-top)"/>
        <path class="knit" d="${TORSO}" fill="url(#knit)"/>
        <path d="M-20,-258 Q0,-240 20,-258" stroke="#000" stroke-opacity=".22" stroke-width="3" fill="none"/>
        <g class="jacket jk-${id}" style="fill:var(--${id}-jacket)">
          <path d="M-76,-234 Q-80,-256 -50,-259 L-22,-259 L-10,-160 L-16,-70 L-64,-70Z"/>
          <path d="M76,-234 Q80,-256 50,-259 L22,-259 L10,-160 L16,-70 L64,-70Z"/>
          <path d="M-22,-259 L-8,-205 L-30,-222Z M22,-259 L8,-205 L30,-222Z" fill="#000" opacity=".18"/>
        </g>
        <g class="strings" stroke="#e8e4dc" stroke-width="3" stroke-linecap="round">
          <path d="M-12,-252 L-15,-200"/><path d="M12,-252 L15,-200"/>
        </g>
        <path d="M-66,-160 Q0,-150 66,-160" stroke="#000" stroke-opacity=".08" stroke-width="10" fill="none"/>
        ${arm(f, "L")}
        ${arm(f, "R")}
        <g class="scarf" style="fill:var(--${id}-scarf)">
          <path d="M-34,-262 Q0,-238 34,-262 Q40,-248 30,-238 Q0,-222 -30,-238 Q-40,-248 -34,-262Z"/>
          <path d="M14,-240 L34,-240 L40,-160 L20,-156Z"/>
          <path d="M20,-160 L40,-162 L42,-150 L22,-148Z" opacity=".6"/>
        </g>
        <g transform="translate(0 -282)"><g class="head"><g transform="translate(0 282)">
          ${face(f)}
          ${hairFront(f)}
        </g></g></g>
      </g></g>
    </g>`;
  }

  function legs(f) {
    return `
    <g class="legs-${f.id}" transform="translate(${f.x} 640)">
      <rect x="-64" y="-16" width="128" height="44" rx="20" fill="${f.pants}"/>
      <rect x="-56" y="16" width="44" height="86" rx="12" fill="${f.pants}"/>
      <rect x="12" y="16" width="44" height="86" rx="12" fill="${f.pants}"/>
      <rect x="-56" y="16" width="112" height="10" fill="#000" opacity=".12"/>
      <ellipse cx="-36" cy="104" rx="28" ry="11" fill="${f.shoes}"/>
      <ellipse cx="36" cy="104" rx="28" ry="11" fill="${f.shoes}"/>
    </g>`;
  }

  window.renderPeople = function () {
    document.getElementById("people").innerHTML = FRIENDS.map(upperBody).join("");
    document.getElementById("legs").innerHTML = FRIENDS.map(legs).join("");
  };

  window.startle = function () {
    const g = document.getElementById("people");
    g.classList.remove("startle");
    void g.getBoundingClientRect(); // restart the animation
    g.classList.add("startle");
    setTimeout(() => g.classList.remove("startle"), 700);
  };
})();
