/* The same lazy DSP graph runs in the local UI and the private VK WebView. */
(() => {
  'use strict';
  const scope = globalThis;
  const frequencies = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const normalize = input => ({
    enabled: input?.enabled === true,
    visualizer: input?.visualizer === true,
    bands: frequencies.map((_value, index) => typeof input?.bands?.[index] === 'number' && Number.isFinite(input.bands[index]) ? Math.max(-12, Math.min(12, input.bands[index])) : 0),
    preamp: typeof input?.preamp === 'number' && Number.isFinite(input.preamp) ? Math.max(-12, Math.min(0, input.preamp)) : 0,
  });
  function create(media, options = {}) {
    let graph = null;
    let destroyed = false;
    let settings = normalize(null);
    let preparedContext = null;
    let spectrumRaw = null;
    let spectrumOutput = null;
    const newContext = () => {
      const Constructor = options.AudioContext || scope.AudioContext || scope.webkitAudioContext;
      if (!Constructor) throw new Error('Эквалайзер недоступен: Web Audio не поддерживается.');
      return new Constructor({ latencyHint: 'playback' });
    };
    function build() {
      const context = preparedContext || newContext();
      preparedContext = null;
      let source;
      try {
        // Allocate and configure the fallible processing nodes before taking
        // ownership of the media element's output (which is irreversible).
        const filters = frequencies.map(frequency => {
          const filter = context.createBiquadFilter();
          filter.type = 'peaking'; filter.frequency.value = Math.min(frequency, context.sampleRate * .49); filter.Q.value = 1.05; filter.gain.value = 0;
          return filter;
        });
        const gain = context.createGain();
        const limiter = context.createDynamicsCompressor();
        limiter.threshold.value = -2; limiter.knee.value = 3; limiter.ratio.value = 20; limiter.attack.value = .002; limiter.release.value = .08;
        const analyser = context.createAnalyser();
        // 2048 samples resolve the bass region instead of collapsing the first
        // octave into a couple of bins. The faster smoothing keeps transients
        // visible while the visualizer applies its own frame-rate independent
        // attack/release envelopes.
        analyser.fftSize = 2048; analyser.smoothingTimeConstant = .55;
        for (let index = 1; index < filters.length; index++) filters[index - 1].connect(filters[index]);
        filters.at(-1).connect(gain); gain.connect(limiter); limiter.connect(analyser); analyser.connect(context.destination);
        source = context.createMediaElementSource(media); source.connect(filters[0]);
        graph = { context, source, filters, gain, limiter, analyser };
      } catch (error) {
        try { source?.disconnect(); } catch { /* teardown */ }
        try { void context.close().catch(() => {}); } catch { /* teardown */ }
        throw new Error('Эквалайзер недоступен для этого источника звука.');
      }
    }
    const smooth = (param, value, at, initial = false) => {
      param.cancelScheduledValues(at);
      if (initial) param.setValueAtTime(value, at);
      else { param.setValueAtTime(param.value, at); param.setTargetAtTime(value, at, .025); }
    };
    function apply(input) {
      if (destroyed) return;
      settings = normalize(input);
      if (!settings.enabled && !settings.visualizer && !graph) return;
      const initial = !graph;
      if (!graph) build();
      const { context, filters, gain, limiter } = graph;
      const at = context.currentTime;
      // Compression is only needed when positive shelves/peaks can create
      // overload. A preamp-only cut and flat profile must remain bit-level
      // neutral apart from their intentional gain change.
      const neutral = !settings.enabled || !settings.bands.some(band => band > 0);
      // Measure the combined response, including overlap between adjacent
      // bands. The limiter handles remaining transient peaks conservatively.
      const points = new Float32Array(1024);
      const response = new Float64Array(points.length).fill(1);
      for (let index = 0; index < points.length; index++) points[index] = 10 * Math.pow(Math.min(22000, context.sampleRate * .499) / 10, index / (points.length - 1));
      for (let index = 0; index < filters.length; index++) {
        const filter = filters[index], next = settings.enabled ? settings.bands[index] : 0;
        // Evaluate the RBJ peaking coefficients separately so automation on
        // audible AudioParams is never cancelled just to measure headroom.
        const amplitude = Math.pow(10, next / 40), omega = 2 * Math.PI * filter.frequency.value / context.sampleRate;
        const alpha = Math.sin(omega) / (2 * filter.Q.value), cosine = Math.cos(omega);
        const numerator = [1 + alpha * amplitude, -2 * cosine, 1 - alpha * amplitude];
        const denominator = [1 + alpha / amplitude, -2 * cosine, 1 - alpha / amplitude];
        for (let point = 0; point < response.length; point++) {
          const angle = 2 * Math.PI * points[point] / context.sampleRate;
          const c1 = Math.cos(angle), c2 = Math.cos(2 * angle), s1 = Math.sin(angle), s2 = Math.sin(2 * angle);
          const magnitude = coefficients => Math.hypot(coefficients[0] + coefficients[1] * c1 + coefficients[2] * c2, coefficients[1] * s1 + coefficients[2] * s2);
          const ratio = magnitude(numerator) / magnitude(denominator);
          response[point] *= Number.isFinite(ratio) ? ratio : 1;
        }
        smooth(filter.gain, next, at, initial);
      }
      const peak = Math.max(1, ...response);
      const margin = settings.enabled && settings.bands.some(band => band > 0) ? Math.pow(10, -.5 / 20) : 1;
      smooth(gain.gain, settings.enabled ? Math.pow(10, settings.preamp / 20) * margin / peak : 1, at, initial);
      // Disabling smoothly returns the connected graph to an exact flat
      // path; disconnecting a MediaElementSource cannot restore native audio.
      smooth(limiter.threshold, neutral ? 0 : -2, at, initial);
      smooth(limiter.ratio, neutral ? 1 : 20, at, initial);
      smooth(limiter.knee, neutral ? 0 : 3, at, initial);
    }
    return {
      apply,
      async prepare() {
        if (destroyed || graph) return;
        if (!preparedContext) preparedContext = newContext();
        const context = preparedContext;
        // A context prepared before the first click can stay suspended under
        // autoplay policy. Retry resume on every prepare call (including the
        // click-driven playback attempt) instead of caching a blocked promise.
        if (context.state === 'suspended') await context.resume();
        if (destroyed || context.state !== 'running') throw new Error('Эквалайзер не запустился.');
      },
      async resume() {
        if (destroyed || !graph) return;
        if (graph.context.state === 'suspended') await graph.context.resume();
        if (!destroyed && graph.context.state !== 'running') throw new Error('Эквалайзер не запустился. Повторите воспроизведение.');
      },
      spectrum(count = 24) {
        if (destroyed || !graph || !settings.visualizer) return null;
        try {
          if (graph.context.state !== 'running') return null;
          const size = Math.max(8, Math.min(48, Math.floor(count || 0)));
          const binCount = graph.analyser.frequencyBinCount;
          if (!spectrumRaw || spectrumRaw.length !== binCount) spectrumRaw = new Float32Array(binCount);
          if (!spectrumOutput || spectrumOutput.length < 48) spectrumOutput = new Float32Array(48);
          const values = spectrumRaw, output = spectrumOutput;
          graph.analyser.getFloatFrequencyData(values);
          let audible = false;
          for (let cursor = 0; cursor < values.length; cursor++) if (Number.isFinite(values[cursor]) && values[cursor] > -108) { audible = true; break; }
          const sampleRate = graph.context.sampleRate || 48000;
          const nyquist = sampleRate / 2;
          for (let index = 0; index < size; index++) {
            if (!audible) { output[index] = 0; continue; }
            const low = 38 * Math.pow(15000 / 38, index / size);
            const high = 38 * Math.pow(15000 / 38, (index + 1) / size);
            const from = Math.max(1, Math.floor(low / nyquist * values.length));
            const to = Math.max(from + 1, Math.min(values.length, Math.ceil(high / nyquist * values.length)));
            let peak = -Infinity;
            for (let cursor = from; cursor < to; cursor++) if (Number.isFinite(values[cursor])) peak = Math.max(peak, values[cursor]);
            // 24 dB of headroom keeps loud tracks from pinning every band at
            // one, while a gentle high-frequency tilt preserves air and hi-hats.
            const normalized = peak === -Infinity ? 0 : Math.max(0, Math.min(1, (peak + 88) / 70));
            const value = Math.min(1, normalized * (1 + index / Math.max(1, size - 1) * .16));
            output[index] = Number.isFinite(value) ? Math.round(value * 1000) / 1000 : 0;
          }
          return Array.from(output.subarray(0, size));
        } catch { return null; }
      },
      get active() { return !destroyed && Boolean(graph) && settings.enabled; },
      get visualizing() { return !destroyed && Boolean(graph) && settings.visualizer; },
      get connected() { return !destroyed && Boolean(graph); },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        if (preparedContext) { try { void preparedContext.close().catch(() => {}); } catch { /* teardown */ } preparedContext = null; }
        if (!graph) return;
        const previous = graph; graph = null;
        for (const node of [previous.source, ...previous.filters, previous.gain, previous.limiter]) { try { node.disconnect(); } catch { /* teardown */ } }
        try { void previous.context.close().catch(() => {}); } catch { /* teardown */ }
      },
    };
  }
  Object.defineProperty(scope, '__PULSE_CREATE_EQUALIZER__', { value: create, configurable: true });
})();
