/** Hands the person a file to keep. */
export function saveFile(name: string, content: BlobPart, type = 'application/yaml') {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }))
  link.download = name.replace(/[\\/:*?"<>|]+/g, '-'); link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
