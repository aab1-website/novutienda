// Genera `heic-hevc-64x48-irot90.heic`: una foto HEIC sintética (HEVC/x265, 64×48, mitad izquierda roja y mitad derecha
// azul) con la transformación `irot` = 90° antihorario, como la orientación que escribe un iPhone. Al verla derecha mide
// 48×64, con el rojo abajo y el azul arriba. No contiene nada de ningún cliente.
//
// Reproducir (necesita ffmpeg con libx265; solo hace falta para regenerar, la prueba usa el archivo ya generado):
//   node pruebas/funciones/fixtures/generar-heic.mjs
// Pasos: ffmpeg codifica UN cuadro HEVC en un MP4 (etiqueta hvc1: el cuadro trae solo los NAL de imagen y VPS/SPS/PPS van
// en la caja hvcC); de ese MP4 se toman la caja hvcC y los bytes del cuadro, y se arma el contenedor HEIF mínimo
// (ftyp, meta con hdlr/pitm/iinf/iprp/iloc, mdat) con una sola imagen primaria.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ANCHO = 64;
const ALTO = 48;
const caja = (tipo, ...partes) => {
  const cuerpo = Buffer.concat(partes);
  const cab = Buffer.alloc(8);
  cab.writeUInt32BE(cuerpo.length + 8, 0);
  cab.write(tipo, 4, 'latin1');
  return Buffer.concat([cab, cuerpo]);
};
const completa = (tipo, version, ...partes) => caja(tipo, Buffer.from([version, 0, 0, 0]), ...partes);
const u32 = (n) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const u16 = (n) => Buffer.from([(n >> 8) & 255, n & 255]);

function buscarCaja(buf, tipo, desde = 0) {
  const i = buf.indexOf(Buffer.from(tipo, 'latin1'), desde + 4);
  if (i < 4) throw new Error(`no hay caja ${tipo}`);
  return buf.subarray(i - 4, i - 4 + buf.readUInt32BE(i - 4));
}

const tmp = mkdtempSync(join(tmpdir(), 'heic-'));
try {
  const mp4 = join(tmp, 'cuadro.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-filter_complex', `color=c=red:s=${ANCHO / 2}x${ALTO}:d=1,format=yuv420p[a];color=c=blue:s=${ANCHO / 2}x${ALTO}:d=1,format=yuv420p[b];[a][b]hstack,format=yuv420p`, '-frames:v', '1', '-c:v', 'libx265', '-x265-params', 'log-level=error:keyint=1', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p', mp4]);
  const datos = readFileSync(mp4);
  const hvcC = buscarCaja(datos, 'hvcC');
  const mdat = buscarCaja(datos, 'mdat').subarray(8);

  const ftyp = caja('ftyp', Buffer.from('heic'), u32(0), Buffer.from('mif1heic'));
  const hdlr = completa('hdlr', 0, u32(0), Buffer.from('pict'), Buffer.alloc(12), Buffer.from([0]));
  const pitm = completa('pitm', 0, u16(1));
  const iinf = completa('iinf', 0, u16(1), completa('infe', 2, u16(1), u16(0), Buffer.from('hvc1'), Buffer.from([0])));
  const ispe = completa('ispe', 0, u32(ANCHO), u32(ALTO));
  const irot = caja('irot', Buffer.from([1])); // 1 = 90° antihorario
  const ipma = completa('ipma', 0, u32(1), u16(1), Buffer.from([3, 0x81, 0x02, 0x83]));
  const iprp = caja('iprp', caja('ipco', hvcC, ispe, irot), ipma);
  const iloc = (offset) => completa('iloc', 0, Buffer.from([0x44, 0x00]), u16(1), u16(1), u16(0), u16(1), u32(offset), u32(mdat.length));
  const meta = (offset) => completa('meta', 0, hdlr, pitm, iinf, iprp, iloc(offset));
  const inicioMdat = ftyp.length + meta(0).length + 8;
  const heic = Buffer.concat([ftyp, meta(inicioMdat), caja('mdat', mdat)]);
  const destino = join(dirname(fileURLToPath(import.meta.url)), 'heic-hevc-64x48-irot90.heic');
  writeFileSync(destino, heic);
  console.log(`${destino}: ${String(heic.length)} bytes`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
