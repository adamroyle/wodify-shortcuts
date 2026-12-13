import type { User, RequestError, LocationsProgramsResponse, Program } from './types.js'

const BASE = 'https://app.wodify.com/WodifyClient'

// data

export type Session = {
  CsrfToken: string
  Cookie: string
  User: User
  Customer: string
}

// utilities

export function toJson<T>(errorResolver?: (json: T) => RequestError) {
  return async (response: Response) => {
    const data = (await response.json()) as T
    if (errorResolver) {
      const error = errorResolver(data)
      if (error.HasError) {
        throw new Error(error.ErrorMessage)
      }
    }
    return data
  }
}

export function getProgramsFromLocationsProgramsResponse(data: LocationsProgramsResponse): Program[] {
  return data.data.Locations.List.map((location) => {
    return location.LocalPrograms.List.map((program) => {
      return {
        Name: program.Name,
        ProgramId: program.ProgramId,
        LocationId: program.LocalLocationId,
        LocationName: location.LocationName,
      }
    })
  }).flat()
}

export const defaultErrorResolver = (responseData: { data: { Response: { Error: RequestError } } }) =>
  responseData.data.Response.Error

export const scheduleErrorResolver = (responseData: { data: { Response: { Error_Schedule: RequestError } } }) =>
  responseData.data.Response.Error_Schedule

export const topLevelErrorResolver = (responseData: { data: { ErrorMessage: string } }): RequestError => {
  return {
    HasError: responseData.data.ErrorMessage.length > 0,
    ErrorMessage: responseData.data.ErrorMessage,
  }
}

type ApiName =
  | 'PrepareLogin'
  | 'Login'
  | 'LocationsPrograms'
  | 'GetClassesAttendance'
  | 'GetClasses'
  | 'GetAllWorkoutData'
  | 'GetClassAccesses'
  | 'CreateClassReservation'
  | 'SignInClass'
  | 'CancelClassReservation'
  | 'GetCustomerDateTime'

const apiEndpoints: { [key in ApiName]: string } = {
  PrepareLogin: 'screenservices/WodifyClient/ActionPrepare_Login',
  Login: 'screenservices/WodifyClient/ActionDo_Login',
  LocationsPrograms: 'screenservices/WodifyClient_CS/ActionSyncLocationsPrograms',
  GetClassesAttendance: 'screenservices/WodifyClient_Class/Classes/Attendance/DataActionGetClasses',
  GetClasses:
    'screenservices/WodifyClient_DataFetch_WB/Schedule_OS/GetClassList_ForClient_WithReservationCounts_WB/DataActionGetClassList_ForClient_WithReservationCounts',
  GetAllWorkoutData:
    'screenservices/WodifyClient_DataFetch_WB/WOD_Flow/GetAllWorkoutData_WB/DataActionGetAllWorkoutData',
  GetClassAccesses:
    'screenservices/WodifyClient_DataFetch_WB/Schedule_OS/GetClassListAccesses_WB/DataActionGetClassListAccesses',
  CreateClassReservation: 'screenservices/WodifyClient_Class/Classes/Class/ServiceAPICreateClassReservation',
  SignInClass: 'screenservices/WodifyClient_Performance/Exercise/Modal_WorkoutSignInToClass/ServiceAPISignInClass_Mobile',
  CancelClassReservation: 'screenservices/WodifyClient_Class/Classes/Class/ServiceAPICancelClassReservation',
  GetCustomerDateTime:
    'screenservices/WodifyClient_DataFetch_WB/Customer_OS/GetCustomerDateTime_WB/DataActionGetCustomerDateTime',
}

type Api = {
  endpoint: string
  apiVersion: string
}

type ApiCache = Record<ApiName, Api>

async function getUrlVersions(): Promise<string[]> {
  // Follow OutSystems' loader rather than relying on optional HTML preload hints.
  const headers = { Accept: 'application/json', 'OutSystems-client-env': 'browser' }
  const versionResponse = await fetch(`${BASE}/moduleservices/moduleversioninfo?${Date.now()}`, { headers })
  if (!versionResponse.ok) throw new Error(`Could not fetch module version: HTTP ${versionResponse.status}`)
  const versionInfo = (await versionResponse.json()) as { versionToken?: unknown } | null
  const versionToken = versionInfo?.versionToken
  if (typeof versionToken !== 'string' || !versionToken) {
    throw new Error('Could not find version token in module-version response')
  }

  const moduleInfoResponse = await fetch(`${BASE}/moduleservices/moduleinfo?${versionToken}`, { headers })
  if (!moduleInfoResponse.ok) throw new Error(`Could not fetch module-info: HTTP ${moduleInfoResponse.status}`)
  const moduleInfo = (await moduleInfoResponse.json()) as {
    manifest?: { urlVersions?: Record<string, string> }
  }
  const urlVersions = moduleInfo.manifest?.urlVersions
  if (!urlVersions) throw new Error('Could not find URL versions in module-info response')

  return Object.keys(urlVersions)
}

const apiScripts: Record<ApiName, string> = {
  PrepareLogin: 'WodifyClient.controller',
  Login: 'WodifyClient.controller',
  LocationsPrograms: 'WodifyClient_CS.controller',
  GetClassesAttendance: 'WodifyClient_Class.Classes.Attendance.mvc',
  CreateClassReservation: 'WodifyClient_Class.Classes.Class.mvc',
  CancelClassReservation: 'WodifyClient_Class.Classes.Class.mvc',
  SignInClass: 'WodifyClient_Performance.Exercise.Modal_WorkoutSignInToClass.mvc',
  GetAllWorkoutData: 'WodifyClient_DataFetch_WB.WOD_Flow.GetAllWorkoutData_WB.mvc',
  GetClasses: 'WodifyClient_DataFetch_WB.Schedule_OS.GetClassList_ForClient_WithReservationCounts_WB.mvc',
  GetClassAccesses: 'WodifyClient_DataFetch_WB.Schedule_OS.GetClassListAccesses_WB.mvc',
  GetCustomerDateTime: 'WodifyClient_DataFetch_WB.Customer_OS.GetCustomerDateTime_WB.mvc',
}

// Resolve only the scripts needed by this request. A class API change must not block workouts.
function createResolver() {
  let manifest: Promise<string[]> | undefined
  const scripts = new Map<string, Promise<string>>()

  async function loadScript(fragment: string) {
    manifest ??= getUrlVersions()
    const urls = await manifest
    const path = urls.find((url) => url.includes(fragment))
    if (!path) throw new Error(`Could not find URL with path fragment: ${fragment}`)
    const response = await fetch(new URL(path, BASE))
    if (!response.ok) throw new Error(`Could not fetch ${fragment}: HTTP ${response.status}`)
    return response.text()
  }

  return async (name: ApiName): Promise<Api> => {
    const fragment = apiScripts[name]
    let script = scripts.get(fragment)
    if (!script) {
      script = loadScript(fragment)
      scripts.set(fragment, script)
    }
    const path = apiEndpoints[name]
    const match = (await script).match(new RegExp(`"${path}",\\s*"([^"]+)"`))
    if (!match) throw new Error(`Could not find api ${name}`)
    return { endpoint: `${BASE}/${path}`, apiVersion: match[1] }
  }
}

export async function createApiCache(): Promise<ApiCache> {
  const resolve = createResolver()
  const names = Object.keys(apiEndpoints) as ApiName[]
  return Object.fromEntries(await Promise.all(names.map(async (name) => [name, await resolve(name)]))) as ApiCache
}

let resolveApi = createResolver()

export async function getApi(apiName: ApiName): Promise<Api> {
  const resolve = resolveApi
  try {
    return await resolve(apiName)
  } catch (error) {
    // Allow the next request in a warm Lambda to retry discovery.
    if (resolve === resolveApi) resolveApi = createResolver()
    throw error
  }
}

export async function callApi(apiName: ApiName, session: Session | null, body: object): Promise<Response> {
  const { endpoint, apiVersion } = await getApi(apiName)
  const start = Date.now()
  console.log(`callApi ${apiName}`)

  const response = await (async () => {
    const maxRetries = 1
    for (let retries = 0; retries <= maxRetries; retries++) {
      const timeoutController = new AbortController()
      const timeoutMs = 3000 * (retries + 1)
      const timeout = setTimeout(() => timeoutController.abort(), timeoutMs)
      try {
        return await fetch(endpoint, {
          signal: timeoutController.signal,
          method: 'POST',
          headers: {
            'content-type': 'application/json; charset=UTF-8',
            'x-csrftoken': session?.CsrfToken || '',
            cookie: session?.Cookie || '',
          },
          body: JSON.stringify({
            versionInfo: { apiVersion },
            ...body,
          }),
        })
      } catch (error) {
        // if error is DOMException (reason is AbortError)
        if (error instanceof DOMException) {
          console.log(`${apiName} TIMED OUT after ${timeoutMs}ms`)
        } else {
          console.log(`${apiName} error`, error)
        }
        if (retries < maxRetries) {
          console.log(`${apiName} Retrying`)
        } else {
          console.log(`${apiName} Giving up`)
          throw error
        }
      } finally {
        clearTimeout(timeout)
      }
    }
    throw new Error('unreachable')
  })()

  console.log(`${apiName} took ${Date.now() - start}ms [${response.status}] ${response.statusText}`)
  return response
}
