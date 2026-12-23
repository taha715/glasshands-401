# Glasshands 401

A front door for a portfolio. The words *HTTP 401, Explore to Authorize* are etched on frosted glass, and a hand waits behind it. Visitors play with the hand, press the one button they are told to leave alone, and the page opens your real work.

**[Open it](https://claude.ai/artifact/SQuJgFcd12oRJGnfecBWbz)** on a laptop or phone.

![A red hand pressed flat against frosted glass, beside the etched words HTTP 401, Explore to Authorize](docs/1-press.jpg)

The hand follows your cursor, or your finger on a phone. Press the glass and it presses back. Hover over a button and it points.

![The hand pointing up at the Taha Who? button](docs/2-point.jpg)

| Button | What the hand does |
| --- | --- |
| Taha Who? | Pounds on the glass |
| Contact | Claws and grips, then calms down |
| Cows | Leaves a single print |
| DO NOT PRESS | Brings the others. They paint the glass until it is covered, then your link opens |

**After Contact**

<p>
  <img src="docs/3-grip.jpg" width="49%" alt="The hand gripping the glass, fingers curled, in the centre of the page">
  <img src="docs/4-claw.jpg" width="49%" alt="The hand clawing at the glass with its fingertips">
</p>

**After DO NOT PRESS**

<p>
  <img src="docs/5-wall-filling.jpg" width="49%" alt="Painted handprints in red, blue, green and yellow dripping down the glass">
  <img src="docs/6-wall-half-full.jpg" width="49%" alt="The glass almost covered in overlapping, dripping handprints">
</p>

## Where to use it

- **In front of a portfolio.** Visitors meet the hand first, then arrive at your site.
- **As an error page.** Change the words to 404 or 403 and give lost visitors something to touch.
- **Before a launch.** Hold the address with a page people will remember, then point the link at the finished site.
- **For a single project or event.** Send it as an invitation that opens the ticket page, film or case study.

## Make it yours

Everything is in [`404-etched.html`](404-etched.html).

**Your link.** Put any address in `data-href`. The page goes there about 35 seconds after the press, once the wall is painted.

```html
<button class="glass-btn danger" data-href="https://your-portfolio.com" ...>DO NOT PRESS</button>
```

**Your words.** Change `text`. The `|` starts a new line.

```js
const E = { text: 'HTTP 401 | Explore to Authorize', ... };
```

**Your buttons.** Rename them freely. `data-act` sets the behaviour: `knock`, `worry` or `print`.

**The feel.** Run it locally and use the panel to tune the hand, the paint and the glass. Press H to hide it.

## Run it

```
npm install
npm run dev
```

Open `/404-etched.html` for the page itself, or `/phone.html` to see it in a phone-sized frame. The root page is the bare hand, used for tuning.

`npm run build` writes a static page to `dist-401/`. Rename `404-etched.html` in there to `index.html` and upload the folder to any web host. Add `#tune` to the address to bring the panel back.

## How it works

- **Glass.** The hand is a 3D model, sliced into layers by its distance from the glass. The further back a layer sits, the more it blurs.
- **Movement.** Springs carry the hand between five poses: open, press, point, fist and claw.
- **Paint.** A simulation on the graphics card stamps each palm, then lets the colour drip, streak and run.

Built with [Three.js](https://threejs.org), [lil-gui](https://lil-gui.georgealways.com) and [Vite](https://vite.dev).

## Credits

- Hand mechanic after [Glass Hand](https://lab.simone-dev.com/glass-hand/) by Simone's Lab.
- Hand model from [WebXR Input Profiles](https://github.com/immersive-web/webxr-input-profiles), MIT, © 2019 Amazon. [Licence](public/hand-left.LICENSE.md).

## Licence

MIT, see [LICENSE](LICENSE). The hand model keeps its own MIT licence, linked above.

Made by [Taha Zubair](https://www.linkedin.com/in/taha-zubair-lums/).
