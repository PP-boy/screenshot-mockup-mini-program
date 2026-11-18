const childProcess = require('child_process')
const fs = require('fs')
const path = require('path')

const projectRoot = path.resolve(__dirname, '..')

function walk(relativeDirectory, extension, output = []) {
  const directory = path.join(projectRoot, relativeDirectory)
  if (!fs.existsSync(directory)) return output
  for (const name of fs.readdirSync(directory)) {
    const relativePath = path.join(relativeDirectory, name)
    const absolutePath = path.join(projectRoot, relativePath)
    const stats = fs.statSync(absolutePath)
    if (stats.isDirectory()) {
      if (name !== 'node_modules') walk(relativePath, extension, output)
    } else if (absolutePath.endsWith(extension)) {
      output.push(relativePath)
    }
  }
  return output
}

function read(relativePath) {
  return fs.readFileSync(path.join(projectRoot, relativePath), 'utf8')
}

function checkJavaScriptSyntax() {
  const files = [
    'app.js',
    ...walk('pages', '.js'),
    ...walk('packages', '.js'),
    ...walk('utils', '.js'),
    ...walk('cloudfunctions', '.js'),
    ...walk('tests', '.js')
  ]
  for (const file of files) {
    childProcess.execFileSync(process.execPath, ['--check', file], {
      cwd: projectRoot,
      stdio: 'pipe'
    })
  }
}

function checkJsonAndRegisteredPages() {
  const jsonFiles = [
    'app.json',
    'project.config.json',
    'sitemap.json',
    ...walk('pages', '.json'),
    ...walk('packages', '.json'),
    ...walk('cloudfunctions', '.json')
  ]
  for (const file of jsonFiles) JSON.parse(read(file))

  const appConfig = JSON.parse(read('app.json'))
  const registeredPages = appConfig.pages.slice()
  for (const subPackage of appConfig.subPackages || []) {
    for (const page of subPackage.pages || []) {
      registeredPages.push(`${subPackage.root}/${page}`)
    }
  }
  for (const page of registeredPages) {
    for (const extension of ['.js', '.json', '.wxml', '.wxss']) {
      const file = `${page}${extension}`
      if (!fs.existsSync(path.join(projectRoot, file))) {
        throw new Error(`已注册页面缺少文件：${file}`)
      }
    }
  }
}

function checkWxmlTags() {
  for (const file of [...walk('pages', '.wxml'), ...walk('packages', '.wxml')]) {
    const source = read(file).replace(/<!--[\s\S]*?-->/g, '')
    const stack = []
    for (const match of source.matchAll(/<\/?([a-zA-Z][\w-]*)\b[^>]*>/g)) {
      const raw = match[0]
      const tag = match[1]
      if (raw.startsWith('</')) {
        const openTag = stack.pop()
        if (openTag !== tag) {
          throw new Error(`WXML 标签不配对：${file}，${raw}`)
        }
      } else if (!raw.endsWith('/>')) {
        stack.push(tag)
      }
    }
    if (stack.length) {
      throw new Error(`WXML 标签未闭合：${file}，${stack.join(', ')}`)
    }
  }
}

function checkWxssBraces() {
  for (const file of ['app.wxss', ...walk('pages', '.wxss'), ...walk('packages', '.wxss')]) {
    const source = read(file).replace(/\/\*[\s\S]*?\*\//g, '')
    let depth = 0
    for (const character of source) {
      if (character === '{') depth += 1
      if (character === '}') depth -= 1
      if (depth < 0) throw new Error(`WXSS 右括号多余：${file}`)
    }
    if (depth !== 0) throw new Error(`WXSS 括号未闭合：${file}`)
  }
}

checkJavaScriptSyntax()
checkJsonAndRegisteredPages()
checkWxmlTags()
checkWxssBraces()

console.log('Static import checks PASS: JS syntax, JSON parsing, registered page files, WXML tag balance, WXSS brace balance.')
