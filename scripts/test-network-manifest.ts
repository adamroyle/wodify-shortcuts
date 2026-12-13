import assert from 'node:assert/strict'
import { createApiCache, getApi } from '../src/wodify/network.js'
import { login } from '../src/wodify/api.js'
import { getWorkout, signin } from '../src/functions.js'

const BASE = 'https://app.wodify.com/WodifyClient'
const VERSION_TOKEN = 'current+version_token'
const MODULE_INFO_PATH = `moduleservices/moduleinfo?${VERSION_TOKEN}`

const assetPaths = [
  '/WodifyClient/scripts/WodifyClient.controller__version.js',
  '/WodifyClient/scripts/WodifyClient_CS.controller__version.js',
  '/WodifyClient/scripts/WodifyClient_Class.Classes.Attendance.mvc__version.js',
  '/WodifyClient/scripts/WodifyClient_Class.Classes.Class.mvc__version.js',
  '/WodifyClient/scripts/WodifyClient_Performance.Exercise.Modal_WorkoutSignInToClass.mvc__version.js',
  '/WodifyClient/scripts/WodifyClient_DataFetch_WB.WOD_Flow.GetAllWorkoutData_WB.mvc__version.js',
  '/WodifyClient/scripts/WodifyClient_DataFetch_WB.Schedule_OS.GetClassList_ForClient_WithReservationCounts_WB.mvc__version.js',
  '/WodifyClient/scripts/WodifyClient_DataFetch_WB.Schedule_OS.GetClassListAccesses_WB.mvc__version.js',
  '/WodifyClient/scripts/WodifyClient_DataFetch_WB.Customer_OS.GetCustomerDateTime_WB.mvc__version.js',
]

const apiVersions = {
  PrepareLogin: ['screenservices/WodifyClient/ActionPrepare_Login', 'prepare-version'],
  Login: ['screenservices/WodifyClient/ActionDo_Login', 'login-version'],
  LocationsPrograms: ['screenservices/WodifyClient_CS/ActionSyncLocationsPrograms', 'locations-version'],
  GetClassesAttendance: [
    'screenservices/WodifyClient_Class/Classes/Attendance/DataActionGetClasses',
    'attendance-version',
  ],
  GetClasses: [
    'screenservices/WodifyClient_DataFetch_WB/Schedule_OS/GetClassList_ForClient_WithReservationCounts_WB/DataActionGetClassList_ForClient_WithReservationCounts',
    'classes-version',
  ],
  GetAllWorkoutData: [
    'screenservices/WodifyClient_DataFetch_WB/WOD_Flow/GetAllWorkoutData_WB/DataActionGetAllWorkoutData',
    'workouts-version',
  ],
  GetClassAccesses: [
    'screenservices/WodifyClient_DataFetch_WB/Schedule_OS/GetClassListAccesses_WB/DataActionGetClassListAccesses',
    'accesses-version',
  ],
  CreateClassReservation: [
    'screenservices/WodifyClient_Class/Classes/Class/ServiceAPICreateClassReservation',
    'reserve-version',
  ],
  SignInClass: [
    'screenservices/WodifyClient_Performance/Exercise/Modal_WorkoutSignInToClass/ServiceAPISignInClass_Mobile',
    'signin-version',
  ],
  CancelClassReservation: [
    'screenservices/WodifyClient_Class/Classes/Class/ServiceAPICancelClassReservation',
    'cancel-version',
  ],
  GetCustomerDateTime: [
    'screenservices/WodifyClient_DataFetch_WB/Customer_OS/GetCustomerDateTime_WB/DataActionGetCustomerDateTime',
    'datetime-version',
  ],
} as const

const codebase = Object.values(apiVersions)
  .map(([endpoint, version]) => `"${endpoint}", "${version}"`)
  .join('\n')

const originalFetch = globalThis.fetch
const requestedUrls: string[] = []
let versionBody: unknown = { versionToken: VERSION_TOKEN }
let versionStatus = 200
let manifestStatus = 200
let workoutOnly = false
let signInCalls = 0
let classLookups = 0
let signInError = ''
let signedInId = ''

globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
  requestedUrls.push(url)
  if (url === `${BASE}/${apiVersions.GetClasses[0]}`) {
    classLookups++
    const List = ['06:00', '07:00'].map((time) => ({
      Id: time,
      Name: `CrossFit GPP: ${time}`,
      StartTime: time + ':00',
      IsAvailable: true,
      ClassReservationStatusId: signedInId === time ? '3' : '0',
    }))
    const response = { Error: { HasError: false }, ResponseClassList: { Class: { List } } }
    return Response.json({ data: { Response: response } })
  }
  if (url === `${BASE}/${apiVersions.SignInClass[0]}`) {
    signInCalls++
    const request = JSON.parse(String(init?.body)).inputParameters.Request
    assert.equal(request.RequestSignInClassClient.ClassId, '06:00')
    const Error_Schedule = { HasError: Boolean(signInError), ErrorMessage: signInError }
    return Response.json({ data: { Response: { NewStatusId: '0', Error_Schedule } } })
  }
  if (url === `${BASE}/${apiVersions.GetAllWorkoutData[0]}`) {
    const request = JSON.parse(String(init?.body))
    assert.equal(request.screenData.variables.In_Request.SelectedDate, '2026-12-14')
    assert.equal(request.versionInfo.apiVersion, 'workouts-version')
    const ResponseWorkout = {
      WorkoutError: { HasError: false },
      ResponseWorkoutActions: { WorkoutComponents: { List: [] } },
    }
    return Response.json({ data: { Response: { ResponseWorkout } } })
  }

  if (
    url === `${BASE}/screenservices/WodifyClient/ActionPrepare_Login` ||
    url === `${BASE}/screenservices/WodifyClient/ActionDo_Login`
  ) {
    if (url.endsWith('ActionDo_Login')) {
      const headers = new Headers(init?.headers)
      assert.equal(headers.get('x-csrftoken'), 'test-csrf')
      assert.equal(headers.get('cookie'), 'session=abc%2B123%3D; nr2W_Theme_UI=csrf%3Dtest-csrf')
    }
    return Response.json(
      {
        data: {
          Response: {
            Error: { HasError: false, ErrorMessage: '' },
            ResponseGetUserData: { UserId: 'test-user' },
            Customer: 'test-customer',
          },
        },
      },
      {
        headers: [
          ['set-cookie', 'session=abc%2B123%3D; Path=/; HttpOnly'],
          ['set-cookie', 'nr2W_Theme_UI=csrf%3Dtest-csrf; Path=/'],
        ],
      }
    )
  }

  if (url === `${BASE}/`) {
    // Wodify no longer advertises module-info in a preload link.
    return new Response('<html><body><div id="reactContainer"></div></body></html>')
  }
  if (url.startsWith(`${BASE}/moduleservices/moduleversioninfo?`)) {
    assert.match(new URL(url).search, /^\?\d+$/)
    return Response.json(versionBody, { status: versionStatus })
  }
  if (url === `${BASE}/${MODULE_INFO_PATH}`) {
    if (manifestStatus !== 200) return new Response('Unavailable', { status: manifestStatus })
    const paths = workoutOnly ? assetPaths.filter((path) => /WodifyClient\.controller|GetAllWorkoutData/.test(path)) : assetPaths
    return Response.json({ manifest: { urlVersions: Object.fromEntries(paths.map((path) => [path, '?version'])) } })
  }
  if (assetPaths.some((path) => url === new URL(path, BASE).toString())) {
    if (!workoutOnly) return new Response(codebase)
    const actions = url.includes('WodifyClient.controller') ? /Login/ : /GetAllWorkoutData/
    return new Response(codebase.split('\n').filter((line) => actions.test(line)).join('\n'))
  }
  return new Response('Not found', { status: 404 })
}

try {
  const cache = await createApiCache()

  assert.deepEqual(
    Object.fromEntries(Object.entries(cache).map(([name, api]) => [name, api.apiVersion])),
    Object.fromEntries(Object.entries(apiVersions).map(([name, [, version]]) => [name, version]))
  )
  assert(requestedUrls.includes(`${BASE}/${MODULE_INFO_PATH}`))
  assert(!requestedUrls.includes(`${BASE}/`))
  assert(!requestedUrls.includes(`${BASE}/pwaServiceWorker.js`))

  workoutOnly = true
  versionStatus = 503
  await assert.rejects(getApi('PrepareLogin'), /HTTP 503/)
  versionStatus = 200
  const workout = await getWorkout({
    username: 'fixture@example.test',
    password: 'fixture-password',
    date: '2026-12-14',
    includeWarmup: false,
    includeExtras: false,
    includeScaled: false,
  })
  assert.equal(workout, 'Oh no! There is no workout posted.')
  const session = await login('fixture@example.test', 'fixture-password')
  assert.equal(session.CsrfToken, 'test-csrf')
  assert.equal(session.Cookie, 'session=abc%2B123%3D; nr2W_Theme_UI=csrf%3Dtest-csrf')
  assert.equal(session.Customer, 'test-customer')

  await assert.rejects(getApi('SignInClass'), /Could not find URL/)
  workoutOnly = false
  const params = {
    username: 'fixture@example.test',
    password: 'fixture-password',
    date: '2026-12-14T05:39:00',
    includeClasses: ['CrossFit GPP'],
    excludeClasses: [],
  }
  signedInId = '06:00'
  assert.match(await signin(params), /already signed in/)
  assert.equal(signInCalls, 0)
  signedInId = ''
  classLookups = 0
  assert.equal(await signin(params), 'You are now signed in to CrossFit GPP: 06:00')
  assert.equal(classLookups, 1)
  assert.equal(signInCalls, 1)
  signInError = 'Class is full'
  await assert.rejects(signin(params), /Class is full/)
  assert.equal(signInCalls, 2)
  assert.equal(classLookups, 2)

  for (const body of [null, {}, { versionToken: '' }, { versionToken: 123 }]) {
    versionBody = body
    await assert.rejects(createApiCache(), /Could not find version token in module-version response/)
  }
  versionBody = { versionToken: VERSION_TOKEN }
  versionStatus = 503
  await assert.rejects(createApiCache(), /Could not fetch module version: HTTP 503/)
  versionStatus = 200
  manifestStatus = 503
  await assert.rejects(createApiCache(), /Could not fetch module-info: HTTP 503/)
  console.log('PASS: manifest discovery, login cookies, missing version tokens, and HTTP errors')
} finally {
  globalThis.fetch = originalFetch
}
