import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('private static-image pipeline decodes JPEG PNG and WebP then attaches the unchanged bytes in order', {
  skip: process.env.LINKY_VIDEO_RUNTIME_TEST !== 'true', timeout: 60_000,
}, async () => {
  const require = createRequire(join(process.cwd(), 'package.json'));
  const { createPrivateMediaPreparer } = require('./dist/services/PrivateMedia.js');
  const directory = mkdtempSync(join(tmpdir(), 'linky-private-image-runtime-'));
  try {
    const images = [];
    for (const [extension, codec, mime] of [['jpg', 'mjpeg', 'image/jpeg'], ['png', 'png', 'image/png'], ['webp', 'libwebp', 'image/webp']]) {
      const path = join(directory, `test.${extension}`);
      execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=1',
        '-frames:v', '1', '-c:v', codec, '-threads', '1', '-update', '1', path],
      { timeout: 10_000, windowsHide: true, stdio: 'pipe' });
      images.push({ bytes: readFileSync(path), mime, extension });
    }
    const did = 'did:plc:abcdefghijklmnopqrstuvwx';
    const source = 'https://bsky.app/profile/test.bsky.social/post/3test';
    const mediaUrl = index => `https://cdn.bsky.app/img/feed_fullsize/plain/${did}/${index}`;
    const metadata = { thread: { $type: 'app.bsky.feed.defs#threadViewPost', post: {
      uri: `at://${did}/app.bsky.feed.post/3test`, author: { did, handle: 'test.bsky.social', labels: [] }, labels: [],
      record: { $type: 'app.bsky.feed.post', text: 'not delivered', embed: {} },
      embed: { $type: 'app.bsky.embed.images#view', images: images.map((_, index) => ({ fullsize: mediaUrl(index) })) },
    } } };
    const prepare = createPrivateMediaPreparer({ dns: async () => ['8.8.8.8'], connect: async request => {
      if (String(request.path).startsWith('/xrpc/')) return new Response(JSON.stringify(metadata),
        { headers: { 'content-type': 'application/json' } });
      const image = images[Number(String(request.path).split('/').pop())];
      return new Response(image.bytes, { headers: { 'content-type': image.mime, 'content-length': String(image.bytes.length) } });
    } });
    const result = await prepare(source, { platforms: ['bluesky'], uploadLimit: 20 * 1024 * 1024 });
    assert(result); assert.deepEqual(result.files.map(file => file.name), images.map((image, index) => `image-${index + 1}.${image.extension}`));
    assert.deepEqual(result.files.map(file => file.attachment), images.map(image => image.bytes));
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('original image inspection preserves generated JPEG PNG and WebP bytes and rejects invalid image inputs', {
  skip: process.env.LINKY_VIDEO_RUNTIME_TEST !== 'true', timeout: 60_000,
}, async () => {
  const require = createRequire(join(process.cwd(), 'package.json'));
  const { createOriginalImageInspector, createStaticImageInspector } = require('./dist/services/VideoAttachment.js');
  const inspect = createStaticImageInspector(), originalInspect = createOriginalImageInspector();
  const directory = mkdtempSync(join(tmpdir(), 'linky-image-runtime-'));
  try {
    for (const [extension, codec, mimeType] of [['jpg', 'mjpeg', 'image/jpeg'], ['png', 'png', 'image/png'], ['webp', 'libwebp', 'image/webp']]) {
      const path = join(directory, `test.${extension}`);
      execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=1',
        '-frames:v', '1', '-c:v', codec, '-threads', '1', '-update', '1', path],
      { timeout: 10_000, windowsHide: true, stdio: 'pipe' });
      const bytes = readFileSync(path), original = Buffer.from(bytes);
      assert.deepEqual(await inspect(bytes, mimeType), { width: 1280, height: 720 });
      if (mimeType !== 'image/webp') assert.deepEqual(await originalInspect(bytes, mimeType), { width: 1280, height: 720 });
      assert.deepEqual(bytes, original, 'inspection must retain exact bytes and native resolution');
      assert.equal(await inspect(bytes, mimeType === 'image/jpeg' ? 'image/png' : 'image/jpeg'), null);
      assert.equal(await inspect(bytes.subarray(0, Math.floor(bytes.length / 2)), mimeType), null);
      assert.equal(await inspect(bytes, mimeType, { signal: AbortSignal.abort() }), null);
      if (mimeType !== 'image/webp') {
        assert.equal(await originalInspect(bytes, mimeType === 'image/jpeg' ? 'image/png' : 'image/jpeg'), null);
        assert.equal(await originalInspect(bytes.subarray(0, Math.floor(bytes.length / 2)), mimeType), null);
        assert.equal(await originalInspect(bytes, mimeType, { signal: AbortSignal.abort() }), null);
      }
      if (mimeType === 'image/jpeg') assert.equal(await inspect(Buffer.concat([bytes, bytes]), mimeType), null, 'multiple JPEG frames are refused');
      if (mimeType === 'image/png') {
        const text = Buffer.from('Comment\0This still image mentions acTL as plain text.'), chunk = Buffer.alloc(text.length + 12);
        chunk.writeUInt32BE(text.length); chunk.write('tEXt', 4, 'ascii'); text.copy(chunk, 8);
        let crc = 0xffffffff;
        for (const byte of chunk.subarray(4, -4)) {
          crc ^= byte;
          for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
        }
        chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, chunk.length - 4);
        const withText = Buffer.concat([bytes.subarray(0, 33), chunk, bytes.subarray(33)]), exact = Buffer.from(withText);
        assert.deepEqual(await inspect(withText, mimeType), { width: 1280, height: 720 });
        assert.deepEqual(await originalInspect(withText, mimeType), { width: 1280, height: 720 });
        assert.deepEqual(withText, exact, 'ancillary text remains unchanged');
        const overflow = Buffer.from(bytes); overflow.writeUInt32BE(0xffffffff, 33);
        assert.equal(await inspect(overflow, mimeType), null);
        assert.equal(await originalInspect(overflow, mimeType), null);
        const badType = Buffer.from(bytes); badType[37] |= 0x80;
        assert.equal(await inspect(badType, mimeType), null, 'chunk types must be ASCII letters');
        assert.equal(await originalInspect(badType, mimeType), null);
        assert.equal(await inspect(bytes.subarray(0, -12), mimeType), null, 'missing IEND is rejected');
        assert.equal(await originalInspect(bytes.subarray(0, -12), mimeType), null);
        assert.equal(await inspect(Buffer.concat([bytes, Buffer.from('trailing')]), mimeType), null);
        assert.equal(await originalInspect(Buffer.concat([bytes, Buffer.from('trailing')]), mimeType), null);
      }
    }
    const animated = join(directory, 'animated.png');
    execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=2',
      '-frames:v', '2', '-c:v', 'apng', '-threads', '1', '-f', 'apng', animated],
    { timeout: 10_000, windowsHide: true, stdio: 'pipe' });
    assert.equal(await inspect(readFileSync(animated), 'image/png'), null);
    assert.equal(await originalInspect(readFileSync(animated), 'image/png'), null);
    const animatedWebp = join(directory, 'animated.webp');
    execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=2',
      '-frames:v', '2', '-c:v', 'libwebp_anim', '-threads', '1', animatedWebp],
    { timeout: 10_000, windowsHide: true, stdio: 'pipe' });
    assert.equal(await inspect(readFileSync(animatedWebp), 'image/webp'), null);
    const tooWide = join(directory, 'oversized.png');
    execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=size=8194x2:rate=1',
      '-frames:v', '1', '-c:v', 'png', '-threads', '1', '-update', '1', tooWide],
    { timeout: 10_000, windowsHide: true, stdio: 'pipe' });
    assert.equal(await inspect(readFileSync(tooWide), 'image/png'), null);
    assert.equal(await originalInspect(readFileSync(tooWide), 'image/png'), null);
    assert.equal(await inspect(Buffer.alloc(8 * 1024 * 1024 + 1), 'image/png'), null);
    assert.equal(await originalInspect(Buffer.alloc(8 * 1024 * 1024 + 1), 'image/png'), null);
    assert.equal(await inspect(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'image/png'), null);
    assert.equal(await originalInspect(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'image/png'), null);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('original media inspection preserves native 720p and 1080p bytes and rejects incompatible codecs', {
  skip: process.env.LINKY_VIDEO_RUNTIME_TEST !== 'true', timeout: 60_000,
}, async () => {
  const require = createRequire(join(process.cwd(), 'package.json'));
  const { createOriginalVideoInspector } = require('./dist/services/VideoAttachment.js');
  const directory = mkdtempSync(join(tmpdir(), 'linky-original-runtime-'));
  try {
    for (const [width, height, codec] of [[1280, 720, 'libx264'], [1920, 1080, 'libx264'], [640, 360, 'mpeg4']]) {
      const input = join(directory, `${width}-${codec}.mp4`);
      execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${width}x${height}:rate=24`,
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100', '-t', '2', '-c:v', codec,
        ...codec === 'libx264' ? ['-preset', 'ultrafast'] : [], '-threads', '2', '-c:a', 'aac', '-pix_fmt', 'yuv420p', input],
      { timeout: 20_000, windowsHide: true, stdio: 'pipe' });
      const bytes = readFileSync(input), copy = Buffer.from(bytes);
      const result = await createOriginalVideoInspector()(bytes);
      assert.deepEqual(bytes, copy, 'Inspection must not transcode or mutate the original');
      if (codec === 'libx264') {
        assert(result); assert.equal(result.width, width); assert.equal(result.height, height);
        assert(result.duration >= 1.9 && result.duration <= 2.2); assert.equal(result.fps, 24);
      } else assert.equal(result, null);
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('production FFmpeg prepares a complete, playable MP4 from a generated test pattern', {
  skip: process.env.LINKY_VIDEO_RUNTIME_TEST !== 'true', timeout: 180_000,
}, async () => {
  const require = createRequire(join(process.cwd(), 'package.json'));
  const { createVideoAttachment, MAX_ATTACHMENT_BYTES } = require('./dist/services/VideoAttachment.js');
  const directory = mkdtempSync(join(tmpdir(), 'linky-runtime-test-'));
  try {
    const input = join(directory, 'input.mp4');
    execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100', '-t', '20', '-c:v', 'libx264',
      '-preset', 'ultrafast', '-threads', '2', '-c:a', 'aac', '-pix_fmt', 'yuv420p', input],
    { timeout: 60_000, windowsHide: true, stdio: 'pipe' });
    const original = readFileSync(input);
    const testLimit = 9 * 1024 * 1024;
    assert(original.length > testLimit, 'test video must exceed this test’s attachment allowance');
    const prepared = await createVideoAttachment()(original, { maxBytes: testLimit });
    assert(prepared?.length && prepared.length <= testLimit && prepared.length <= MAX_ATTACHMENT_BYTES);
    const output = join(directory, 'output.mp4');
    writeFileSync(output, prepared);
    const metadata = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
      'format=duration:stream=codec_type,codec_name,width,height', '-of', 'json', output],
    { encoding: 'utf8', timeout: 15_000, windowsHide: true }));
    const video = metadata.streams.find(stream => stream.codec_type === 'video');
    assert.equal(video.codec_name, 'h264');
    assert.equal(video.width, 1920);
    assert.equal(video.height, 1080);
    assert.equal(metadata.streams.find(stream => stream.codec_type === 'audio').codec_name, 'aac');
    assert(Number(metadata.format.duration) >= 19.9 && Number(metadata.format.duration) <= 20.1);

    const frontMetadata = join(directory, 'faststart.mp4');
    execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-i', input, '-c', 'copy', '-movflags', '+faststart', frontMetadata],
      { timeout: 15_000, windowsHide: true, stdio: 'pipe' });
    const streamInput = readFileSync(frontMetadata);
    let encoding = false, ended = false, cancelled = 0;
    const streamed = await createVideoAttachment()({ size: streamInput.length, cancel: () => { cancelled++; },
      stream: (async function* () {
        for (let offset = 0; offset < streamInput.length; offset += 256 * 1024) {
          if (offset) assert.equal(encoding, true, 'FFmpeg should start before the entire source is read');
          yield streamInput.subarray(offset, offset + 256 * 1024);
        }
        ended = true;
      })(),
    }, { maxBytes: testLimit, onEncoding: () => { assert.equal(ended, false); encoding = true; } });
    assert(streamed?.length && streamed.length <= testLimit);
    assert.equal(cancelled, 1);
    writeFileSync(output, streamed);
    const streamedMetadata = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
      'format=duration:stream=codec_type,codec_name,width,height', '-of', 'json', output],
    { encoding: 'utf8', timeout: 15_000, windowsHide: true }));
    assert.deepEqual(streamedMetadata, metadata, 'streaming must preserve the complete output and codecs');
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-i', output, '-f', 'null', '-'],
      { timeout: 30_000, windowsHide: true, stdio: 'pipe' });
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('production FFmpeg keeps native portrait and rotated dimensions without upscaling smaller sources', {
  skip: process.env.LINKY_VIDEO_RUNTIME_TEST !== 'true', timeout: 90_000,
}, async () => {
  const require = createRequire(join(process.cwd(), 'package.json'));
  const { createVideoAttachment } = require('./dist/services/VideoAttachment.js');
  const directory = mkdtempSync(join(tmpdir(), 'linky-runtime-test-'));
  const ffmpeg = args => execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', ...args],
    { timeout: 30_000, windowsHide: true, stdio: 'pipe' });
  const hasDisplayRotation = execFileSync('ffmpeg', ['-hide_banner', '-h', 'long'],
    { encoding: 'utf8', windowsHide: true }).includes('-display_rotation');
  try {
    for (const [width, height, rotation, expectedWidth, expectedHeight] of [
      [1080, 1920, 0, 1080, 1920], [720, 1280, 0, 720, 1280], [640, 360, 0, 640, 360],
      [1920, 1080, 90, 1080, 1920], [2560, 1440, 0, 1920, 1080],
    ]) {
      let input = join(directory, 'input.mp4');
      const output = join(directory, 'output.mp4');
      ffmpeg(['-f', 'lavfi', '-i', `testsrc2=size=${width}x${height}:rate=12`, '-t', '1',
        '-c:v', 'mpeg4', '-q:v', '4', '-threads', '2', input]);
      if (rotation) {
        const rotated = join(directory, 'rotated.mp4');
        // Support the local FFmpeg's display_rotation option and production's legacy rotate tag.
        ffmpeg(hasDisplayRotation ? ['-display_rotation', String(rotation), '-i', input, '-c', 'copy', rotated] :
          ['-i', input, '-c', 'copy', '-metadata:s:v:0', `rotate=${rotation}`, rotated]);
        input = rotated;
        const source = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
          '-show_entries', 'stream_side_data=rotation', '-of', 'json', input],
        { encoding: 'utf8', windowsHide: true })).streams[0];
        assert.equal(source.side_data_list?.[0]?.rotation, rotation, 'fixture must carry display rotation');
      }
      const prepared = await createVideoAttachment()(readFileSync(input));
      assert(prepared?.length, `${width}x${height}, rotation ${rotation} must encode`);
      writeFileSync(output, prepared);
      const video = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height,nb_frames,duration', '-of', 'json', output],
      { encoding: 'utf8', timeout: 15_000, windowsHide: true })).streams[0];
      assert.equal(video.width, expectedWidth, `${width}x${height}, rotation ${rotation}: width`);
      assert.equal(video.height, expectedHeight, `${width}x${height}, rotation ${rotation}: height`);
      assert.equal(Number(video.nb_frames), 12);
      assert(Math.abs(Number(video.duration) - 1) < 0.01);
      ffmpeg(['-xerror', '-i', output, '-f', 'null', '-']);
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('production FFmpeg remuxes a fitting 24 fps source without quality loss and rejects a truncated stream', {
  skip: process.env.LINKY_VIDEO_RUNTIME_TEST !== 'true', timeout: 60_000,
}, async t => {
  const require = createRequire(join(process.cwd(), 'package.json'));
  const { createVideoAttachment } = require('./dist/services/VideoAttachment.js');
  const directory = mkdtempSync(join(tmpdir(), 'linky-runtime-test-'));
  try {
    const source = join(directory, 'source.mp4'), output = join(directory, 'output.mp4');
    execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=24',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100', '-t', '2', '-c:v', 'libx264',
      '-preset', 'ultrafast', '-threads', '2', '-c:a', 'aac', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', source],
    { timeout: 30_000, windowsHide: true, stdio: 'pipe' });
    const bytes = readFileSync(source);
    const streamed = () => (async function* () {
      for (let offset = 0; offset < bytes.length; offset += 64 * 1024) yield bytes.subarray(offset, offset + 64 * 1024);
    })();
    const remuxed = await createVideoAttachment()({ stream: streamed(), size: bytes.length });
    assert(remuxed?.length);
    writeFileSync(output, remuxed);
    const packets = path => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', path,
      '-map', '0:v:0', '-map', '0:a:0', '-c', 'copy', '-f', 'streamhash', '-hash', 'sha256', '-'],
    { encoding: 'utf8', timeout: 15_000, windowsHide: true }).trim();
    assert.equal(packets(output), packets(source), 'video and audio compressed packets must be unchanged');
    const metadata = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
      'stream=width,height,avg_frame_rate', '-of', 'json', output], { encoding: 'utf8', windowsHide: true }));
    assert.equal(metadata.streams[0].width, 1920);
    assert.equal(metadata.streams[0].height, 1080);
    assert.equal(metadata.streams[0].avg_frame_rate, '24/1');

    let cancelled = 0;
    const broken = await createVideoAttachment()({ stream: (async function* () {
      yield bytes.subarray(0, 64 * 1024);
      yield bytes.subarray(64 * 1024, Math.floor(bytes.length / 2));
    })(), size: bytes.length, cancel: () => { cancelled++; } });
    assert.equal(broken, null);
    assert.equal(cancelled, 1);

    let began;
    const started = new Promise(resolve => { began = resolve; });
    let release;
    const stalled = new Promise(resolve => { release = resolve; });
    let timeoutCancellation = 0;
    t.mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const pending = createVideoAttachment()({ size: bytes.length, stream: (async function* () {
        yield bytes.subarray(0, Math.floor(bytes.length / 2));
        await stalled;
        yield bytes.subarray(Math.floor(bytes.length / 2));
      })(), cancel: () => { timeoutCancellation++; release(); } }, { onEncoding: () => { began(); } });
      await started;
      t.mock.timers.tick(150_001);
      assert.equal(await pending, null, 'the actual child process must stop at its deadline, even when download stalls');
      assert.equal(timeoutCancellation, 1);
    } finally { t.mock.timers.reset(); release(); }
    assert.ok(await createVideoAttachment()(bytes), 'timeout cleanup must release the global converter slot');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('production FFmpeg preserves variable frame timing while encoding a compatible bounded MP4', {
  skip: process.env.LINKY_VIDEO_RUNTIME_TEST !== 'true', timeout: 60_000,
}, async () => {
  const require = createRequire(join(process.cwd(), 'package.json'));
  const { createVideoAttachment } = require('./dist/services/VideoAttachment.js');
  const directory = mkdtempSync(join(tmpdir(), 'linky-runtime-test-'));
  try {
    const source = join(directory, 'variable.mp4'), output = join(directory, 'output.mp4');
    execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30',
      '-t', '2', '-vf', 'select=if(lt(t\\,1)\\,1\\,not(mod(n\\,2)))', '-fps_mode', 'vfr',
      '-c:v', 'mpeg4', '-q:v', '2', '-threads', '2', '-movflags', '+faststart', source],
    { timeout: 15_000, windowsHide: true, stdio: 'pipe' });
    const prepared = await createVideoAttachment()(readFileSync(source));
    assert(prepared?.length, 'variable-rate inputs below the cap must not be rejected or inflated to 30 fps');
    writeFileSync(output, prepared);
    const probe = path => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=avg_frame_rate,nb_frames,duration', '-of', 'json', path],
    { encoding: 'utf8', timeout: 15_000, windowsHide: true })).streams[0];
    const before = probe(source), after = probe(output);
    assert.equal(after.nb_frames, before.nb_frames);
    const frames = path => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'frame=best_effort_timestamp_time,pkt_duration_time,duration_time', '-of', 'json', path],
    { encoding: 'utf8', timeout: 15_000, windowsHide: true })).frames;
    const sourceFrames = frames(source), outputFrames = frames(output);
    const timestamps = values => values.map(frame => Number(frame.best_effort_timestamp_time));
    assert.deepEqual(timestamps(outputFrames), timestamps(sourceFrames), 'encoding must retain every source frame timestamp below the cap');
    // FFmpeg versions differ in final VFR packet duration; validate actual frame times and at most one tail-frame hold.
    const finalDuration = values => Number(values.at(-1).duration_time ?? values.at(-1).pkt_duration_time);
    const presentationEnd = values => Number(values.at(-1).best_effort_timestamp_time) + finalDuration(values);
    const finalInterval = Number(sourceFrames.at(-1).best_effort_timestamp_time) - Number(sourceFrames.at(-2).best_effort_timestamp_time);
    assert(finalDuration(outputFrames) > 0 && Number.isFinite(finalDuration(outputFrames)));
    assert(Math.abs(presentationEnd(outputFrames) - presentationEnd(sourceFrames)) <= finalInterval + 0.000001,
      'the final frame hold must stay within one observed source-frame interval');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('production FFmpeg caps 40, 50 and 60 fps sources near 30 without dropping half their frames unnecessarily', {
  skip: process.env.LINKY_VIDEO_RUNTIME_TEST !== 'true', timeout: 60_000,
}, async () => {
  const require = createRequire(join(process.cwd(), 'package.json'));
  const { createVideoAttachment } = require('./dist/services/VideoAttachment.js');
  const directory = mkdtempSync(join(tmpdir(), 'linky-runtime-test-'));
  try {
    for (const rate of [40, 50, 60]) {
      const source = join(directory, `source-${rate}.mp4`), output = join(directory, `output-${rate}.mp4`);
      execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=size=640x360:rate=${rate}`,
        '-t', '2', '-c:v', 'mpeg4', '-q:v', '2', '-threads', '2', '-movflags', '+faststart', source],
      { timeout: 15_000, windowsHide: true, stdio: 'pipe' });
      const result = await createVideoAttachment()(readFileSync(source));
      assert(result?.length, `${rate} fps source must produce a complete video`);
      writeFileSync(output, result);
      const stream = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
        'stream=nb_frames,duration', '-of', 'json', output], { encoding: 'utf8', timeout: 15_000, windowsHide: true })).streams[0];
      assert(Number(stream.nb_frames) >= 59 && Number(stream.nb_frames) <= 61, 'retain approximately 30 frames per second');
      assert(Number(stream.duration) >= 1.9 && Number(stream.duration) <= 2.1);
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
