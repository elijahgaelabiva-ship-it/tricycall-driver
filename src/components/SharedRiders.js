'use client'

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'

const ACTIVE = ['accepted', 'arrived', 'ongoing']
const NEAR_KM = 0.8 // how far off the current route a new pickup may be
const MAX_ANGLE = 45 // how different the new rider's direction may be, in degrees

// Flat-earth x/y in km: accurate enough within one town.
const xy = (lat, lng) => ({ x: lng * 111.32 * Math.cos((lat * Math.PI) / 180), y: lat * 110.57 })
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
function distanceToLine(p, a, b) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
  return gap(p, { x: a.x + t * dx, y: a.y + t * dy })
}
const angle = (a, b) => (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI

// Straight-line check: is the new pickup near the route, going the same way?
function onTheWay(request, riders, here) {
  const start = here ? xy(here.lat, here.lng) : xy(riders[0].pickup_lat, riders[0].pickup_lng)
  const end = riders
    .map((r) => xy(r.dropoff_lat, r.dropoff_lng))
    .sort((a, b) => gap(start, b) - gap(start, a))[0]
  const from = xy(request.pickup_lat, request.pickup_lng)
  const to = xy(request.dropoff_lat, request.dropoff_lng)
  const turn = Math.abs(((angle(from, to) - angle(start, end) + 540) % 360) - 180)
  return distanceToLine(from, start, end) <= NEAR_KM && turn <= MAX_ANGLE
}

export default function SharedRiders({ trip, driverLocation }) {
  const [active, setActive] = useState([])
  const [requests, setRequests] = useState([])
  const [maxSeats, setMaxSeats] = useState(4)
  const [error, setError] = useState('')

  useEffect(() => {
    const load = async () => {
      const [mine, open, settings] = await Promise.all([
        supabase.from('trips').select('*').eq('driver_id', trip.driver_id).in('status', ACTIVE),
        supabase.from('trips').select('*').eq('status', 'requested').eq('ride_type', 'shared')
          .gte('requested_at', new Date(Date.now() - 15 * 60 * 1000).toISOString()),
        supabase.from('fare_settings').select('max_seats')
          .order('updated_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle(),
      ])
      setActive(mine.data || [])
      setRequests(open.data || [])
      if (settings.data?.max_seats) setMaxSeats(settings.data.max_seats)
    }
    load()
    const interval = setInterval(load, 5000)
    return () => clearInterval(interval)
  }, [trip.driver_id, trip.status])

  if (trip.ride_type !== 'shared') return null

  const taken = active.reduce((sum, t) => sum + (t.seats || 1), 0)
  const others = active.filter((t) => t.id !== trip.id)
  const matches = active.length
    ? requests.filter((r) => r.seats <= maxSeats - taken && onTheWay(r, active, driverLocation))
    : []

  const accept = async (id) => {
    setError('')
    const { data, error } = await supabase
      .from('trips')
      .update({ driver_id: trip.driver_id, status: 'accepted' })
      .eq('id', id)
      .eq('status', 'requested')
      .select()
    if (error || !data?.length) setError(error?.message || 'That ride is no longer available.')
    else window.location.assign(`/trip/${id}`)
  }

  return (
    <div className="mb-3 max-h-40 space-y-2 overflow-y-auto">
      <p className="text-sm font-bold text-ink">Shared ride: {taken} of {maxSeats} seats taken</p>
      {others.map((t) => (
        <button
          key={t.id}
          onClick={() => window.location.assign(`/trip/${t.id}`)}
          className="flex h-11 w-full items-center justify-between rounded-xl border border-line px-3 text-sm text-ink"
        >
          <span>Other rider ({t.status}), {t.seats} seat(s)</span>
          <span className="font-bold">Open</span>
        </button>
      ))}
      {matches.map((r) => (
        <button
          key={r.id}
          onClick={() => accept(r.id)}
          className="flex h-11 w-full items-center justify-between rounded-xl bg-mist px-3 text-sm text-ink"
        >
          <span>On your way: ₱{Number(r.fare).toFixed(2)}, {r.seats} seat(s)</span>
          <span className="font-bold">Accept</span>
        </button>
      ))}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  )
}
