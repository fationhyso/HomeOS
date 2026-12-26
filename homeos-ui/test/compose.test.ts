import { expect, test } from 'vitest'
import { parse } from 'yaml'
import { blankApp, fromEngine, followPort, importCompose, problems, readForm, splitImage, toInstall, writeForm, type AppForm } from '../src/settings/compose'

const YAML = `name: gamma
services:
    second:
        command: [sleep, "1000"]
        image: nginx:alpine
        networks:
            default: null
    web:
        environment:
            A: x=y
            B: "5"
        image: reg.local:5000/team/nginx:1.2
        networks:
            default: null
        healthcheck:
            test: [CMD, "true"]
        deploy:
            resources:
                limits:
                    memory: "536870912"
                reservations:
                    memory: "1000"
        ports:
            - mode: ingress
              target: 80
              published: "9133"
              protocol: tcp
        volumes:
            - type: bind
              source: /DATA/AppData/gamma
              target: /data
              read_only: true
        devices: ["/dev/dri:/dev/dri:rwm"]
networks:
    default:
        name: gamma_default
x-casaos:
    main: web
    port_map: "9133"
    scheme: http
    title:
        en_us: Gamma
    tips:
        custom: hello
`
const edit = (yaml: string, change: (f: AppForm) => void, installing = false) => {
  const before = readForm(yaml, 'en_us'), after = structuredClone(before)
  change(after)
  return writeForm(yaml, before, after, installing)
}

test('reads an installed app, main part first', () => {
  const form = readForm(YAML, 'en_us')
  expect(form).toMatchObject({ name: 'gamma', title: 'Gamma', port: '9133', scheme: 'http' })
  expect(form.services.map((s) => s.key)).toEqual(['web', 'second'])
  expect(form.services[0]).toMatchObject({
    image: 'reg.local:5000/team/nginx', tag: '1.2', network: 'default', memory: 512, privileged: false, restart: '', cpu: 0,
    ports: [{ host: '9133', container: '80', protocol: 'tcp' }], volumes: [{ host: '/DATA/AppData/gamma', container: '/data' }],
    env: [{ key: 'A', value: 'x=y' }, { key: 'B', value: '5' }], devices: [{ host: '/dev/dri', container: '/dev/dri' }],
  })
  expect(form.services[1]!.command).toEqual(['sleep', '1000'])
})

test('saving without changes gives back exactly the same file', () => {
  expect(writeForm(YAML, readForm(YAML, 'en_us'), readForm(YAML, 'en_us'), false)).toBe(YAML)
})

test('one change leaves everything else alone, including parts the form does not show', () => {
  const next = parse(edit(YAML, (f) => { f.services[0]!.ports[0]!.host = '9134'; f.port = '9134' })), old = parse(YAML)
  old.services.web.ports[0].published = '9134'; old['x-casaos'].port_map = '9134'
  expect(next).toEqual(old)
})

test('adds, changes and removes rows without losing the extras of the others', () => {
  const web = parse(edit(YAML, (f) => {
    const s = f.services[0]!
    s.volumes[0]!.host = '/DATA/new'; s.volumes.push({ host: '/DATA/Media', container: '/media' })
    s.ports.push({ host: '127.0.0.1:53', container: '53', protocol: 'both' }, { host: '5000-5005', container: '5000-5005', protocol: 'udp' })
    s.env = [s.env[1]!, { key: 'C', value: '08' }, { key: '', value: '' }]
    s.devices[0]!.host = '/dev/dri2'; s.command = ['run', 'fast']
  })).services.web
  expect(web.volumes).toEqual([{ type: 'bind', source: '/DATA/new', target: '/data', read_only: true }, { type: 'bind', source: '/DATA/Media', target: '/media' }])
  expect(web.ports.slice(1)).toEqual([{ target: 53, published: '53', protocol: 'tcp', host_ip: '127.0.0.1' }, { target: 53, published: '53', protocol: 'udp', host_ip: '127.0.0.1' }, '5000-5005:5000-5005/udp'])
  expect(web.environment).toEqual({ B: '5', C: '08' })
  expect(web.devices).toEqual(['/dev/dri2:/dev/dri:rwm'])
  expect(web.command).toEqual(['run', 'fast'])
})

test('network, memory, name and switches', () => {
  const out = parse(edit(YAML, (f) => { const s = f.services[0]!; s.network = 'lan'; s.memory = 0; s.privileged = true; s.cpu = 50; s.restart = 'always'; s.caps = ['NET_ADMIN']; s.containerName = 'gam'; s.tag = '2'; f.title = 'My G' }))
  expect(out.services.web).toMatchObject({ networks: ['lan'], privileged: true, cpu_shares: 50, restart: 'always', cap_add: ['NET_ADMIN'], container_name: 'gam', image: 'reg.local:5000/team/nginx:2' })
  expect(out.services.web.deploy.resources).toEqual({ reservations: { memory: '1000' } })
  expect(out.networks.lan).toEqual({ name: 'lan', external: true })
  expect(out['x-casaos'].title).toEqual({ en_us: 'Gamma', custom: 'My G' })
  const host = parse(edit(YAML, (f) => { f.services[0]!.network = 'host' })).services.web
  expect(host.network_mode).toBe('host'); expect(host.networks).toBeUndefined()
})

test('a dollar sign in a password survives reading and saving', () => {
  // The engine doubles dollar signs when it is read, but takes what is saved as it is.
  expect(fromEngine('PASS: pa$$1')).toBe('PASS: pa$1')
  // A new install reads them twice, so real dollar signs are doubled for it; its own variables are left alone.
  const yaml = edit(blankApp(), (f) => { f.services[0]!.env = [{ key: 'P', value: 'pa$word$1' }, { key: 'T', value: '$TZ' }, { key: 'D', value: '/x/$AppID' }] }, true)
  expect(parse(yaml).services.app.environment).toEqual({ P: 'pa$$word$$1', T: '$TZ', D: '/x/$AppID' })
  expect(toInstall('P: pa$$w')).toBe('P: pa$$$$w')
})

test('splits images with registries, ports and digests', () => {
  expect(splitImage('nginx')).toEqual(['nginx', ''])
  expect(splitImage('a.b:5000/x')).toEqual(['a.b:5000/x', ''])
  expect(splitImage('a.b:5000/x:1')).toEqual(['a.b:5000/x', '1'])
  expect(splitImage('x@sha256:abc')).toEqual(['x@sha256:abc', ''])
})

test('imports Compose files and fills in what CasaOS needs', () => {
  const out = parse(importCompose('services:\n  My Web:\n    image: jelly/fin:1\n    ports: ["8096:80"]\n    volumes:\n      - data:/config\n      - ./films:/movies\n      - /keep/this:/music:ro\nvolumes:\n  data:\n'))
  expect(out.name).toBe('my-web')
  expect(out['x-casaos']).toMatchObject({ main: 'My Web', port_map: '8096', scheme: 'http', index: '/', title: { en_us: 'My Web' } })
  expect(out.services['My Web'].volumes).toEqual(['/DATA/AppData/my-web/config:/config', '/DATA/Media/Movies:/movies', '/keep/this:/music:ro'])
  expect(importCompose(YAML)).toBe(YAML) // already complete
  expect(() => importCompose('hello')).toThrow(/Compose/)
  expect(() => importCompose('a: [')).toThrow(/Compose/)
})

test('finds what still needs correcting', () => {
  const form = readForm(blankApp(), 'en_us')
  expect(problems(form)).toMatchObject({ 'app.image': expect.any(String), title: expect.any(String) })
  form.title = 'A'; Object.assign(form.services[0]!, { image: 'nginx', ports: [{ host: '70000', container: '80', protocol: 'tcp' }], volumes: [{ host: '', container: '/x' }], containerName: '-bad' })
  expect(Object.keys(problems(form)).sort()).toEqual(['app.containerName', 'app.ports.0', 'app.volumes.0'])
})

test('the web page follows its port when that port is moved', () => {
  const before = readForm(YAML, 'en_us'), moved = (host: string) => { const f = structuredClone(before); f.services[0]!.ports[0]!.host = host; return followPort(before, f) }
  expect(moved('9134')).toBe('9134')
  expect(moved('127.0.0.1:9134')).toBe('9134')
  expect(moved('')).toBe('9133') // still being typed
  const gone = structuredClone(before); gone.services[0]!.ports = []
  expect(followPort(before, gone)).toBe('9133')
  // A page on a port that is not in the list stays where it is.
  const other = readForm(YAML.replace('port_map: "9133"', 'port_map: "443"'), 'en_us'), edited = structuredClone(other)
  edited.services[0]!.ports[0]!.host = '9134'
  expect(followPort(other, edited)).toBe('443')
})
