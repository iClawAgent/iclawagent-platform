import sharp from 'sharp'
import pngToIco from 'png-to-ico'
import { readFileSync, writeFileSync } from 'fs'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const svgPath = resolve(__dirname, '../src/app/icon.svg')
const outPath = resolve(__dirname, '../src/app/favicon.ico')

const svgBuffer = readFileSync(svgPath)

const sizes = [16, 32, 48]

const pngBuffers = await Promise.all(
  sizes.map((size) =>
    sharp(svgBuffer)
      .resize(size, size)
      .png()
      .toBuffer()
  )
)

const icoBuffer = await pngToIco(pngBuffers)
writeFileSync(outPath, icoBuffer)

console.log(`favicon.ico generated at ${outPath} (sizes: ${sizes.join(', ')})`)
