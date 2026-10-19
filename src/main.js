import Matter from 'matter-js'
import opentype from 'opentype.js'
import decomp from 'poly-decomp'

// Make poly-decomp available to Matter.js
window.decomp = decomp

const { Engine, Render, Runner, Bodies, Composite, Body, Events, Common } = Matter

// DOM Elements
const canvas = document.getElementById('simulation-canvas')
const ctx = canvas.getContext('2d')
const runBtn = document.getElementById('run-btn')
const stopBtn = document.getElementById('stop-btn')
const exportBtn = document.getElementById('export-btn')
const copySvgBtn = document.getElementById('copy-svg-btn')
const jiggleBtn = document.getElementById('jiggle-btn')
const statusIndicator = document.getElementById('status-indicator')
const statusText = document.getElementById('status-text')
const progressBar = document.getElementById('progress-bar')
const progressFill = document.getElementById('progress-fill')
const fontPreview = document.getElementById('font-preview')

// Control inputs
const charactersInput = document.getElementById('characters')
const textScaleInput = document.getElementById('text-scale')
const textScaleValue = document.getElementById('text-scale-value')
const sizeVariationInput = document.getElementById('size-variation')
const sizeVariationValue = document.getElementById('size-variation-value')
const charCountInput = document.getElementById('char-count')
const charCountValue = document.getElementById('char-count-value')
const contourDetailInput = document.getElementById('contour-detail')
const contourDetailValue = document.getElementById('contour-detail-value')
const collisionPaddingInput = document.getElementById('collision-padding')
const collisionPaddingValue = document.getElementById('collision-padding-value')
const textColorInput = document.getElementById('text-color')
const textColorValue = document.getElementById('text-color-value')
const bgColorInput = document.getElementById('bg-color')
const bgColorValue = document.getElementById('bg-color-value')
const exportWidthInput = document.getElementById('export-width')
const exportHeightInput = document.getElementById('export-height')

// State
let currentFont = null
let simulationComplete = false
let simulationStopped = false
let finalBodies = []
let engine = null
let allSimBodies = [] // Store all bodies for jiggle functionality
let simWorld = null // Store world reference
let simParams = {} // Store simulation parameters for jiggle

// Initialize range input displays
function initRangeInputs() {
  textScaleInput.addEventListener('input', () => {
    textScaleValue.textContent = `${textScaleInput.value}px`
  })
  sizeVariationInput.addEventListener('input', () => {
    sizeVariationValue.textContent = `${sizeVariationInput.value}%`
  })
  charCountInput.addEventListener('input', () => {
    charCountValue.textContent = charCountInput.value
  })
  contourDetailInput.addEventListener('input', () => {
    contourDetailValue.textContent = contourDetailInput.value
  })
  collisionPaddingInput.addEventListener('input', () => {
    collisionPaddingValue.textContent = `${collisionPaddingInput.value}px`
  })
  textColorInput.addEventListener('input', () => {
    textColorValue.textContent = textColorInput.value
  })
  bgColorInput.addEventListener('input', () => {
    bgColorValue.textContent = bgColorInput.value
  })
}

// Load font from fonts folder
async function loadFont() {
  fontPreview.textContent = 'Loading font...'
  fontPreview.style.fontFamily = 'inherit'
  
  try {
    currentFont = await opentype.load('/fonts/FCaslon12ITC-Regular.otf')
    fontPreview.textContent = charactersInput.value.slice(0, 8) || 'ABC'
    updateFontPreview()
    setStatus('ready', 'Font loaded')
  } catch (err) {
    console.error('Font load error:', err)
    fontPreview.textContent = 'Failed to load font'
    currentFont = null
    setStatus('ready', 'Font load failed')
  }
}

function updateFontPreview() {
  if (!currentFont) return
  const chars = charactersInput.value.slice(0, 8) || 'ABC'
  fontPreview.textContent = chars
}

charactersInput.addEventListener('input', updateFontPreview)

// Status management
function setStatus(status, text) {
  statusIndicator.className = 'status-indicator'
  if (status === 'running') {
    statusIndicator.classList.add('running')
  } else if (status === 'complete') {
    statusIndicator.classList.add('complete')
  }
  statusText.textContent = text
}

function setProgress(percent) {
  progressBar.style.display = 'block'
  progressFill.style.width = `${percent}%`
}

function hideProgress() {
  progressBar.style.display = 'none'
  progressFill.style.width = '0%'
}

// Convert path to polygon points with adaptive sampling
function pathToPolygon(path, detail = 3) {
  const points = []
  let currentX = 0
  let currentY = 0
  let startX = 0
  let startY = 0
  
  const step = 1 / (detail * 2)
  
  for (const cmd of path.commands) {
    switch (cmd.type) {
      case 'M':
        currentX = cmd.x
        currentY = cmd.y
        startX = cmd.x
        startY = cmd.y
        break
        
      case 'L':
        points.push({ x: cmd.x, y: cmd.y })
        currentX = cmd.x
        currentY = cmd.y
        break
        
      case 'Q':
        // Quadratic bezier - sample along curve
        for (let t = step; t <= 1; t += step) {
          const x = (1 - t) * (1 - t) * currentX + 2 * (1 - t) * t * cmd.x1 + t * t * cmd.x
          const y = (1 - t) * (1 - t) * currentY + 2 * (1 - t) * t * cmd.y1 + t * t * cmd.y
          points.push({ x, y })
        }
        currentX = cmd.x
        currentY = cmd.y
        break
        
      case 'C':
        // Cubic bezier - sample along curve
        for (let t = step; t <= 1; t += step) {
          const x = Math.pow(1 - t, 3) * currentX + 
                    3 * Math.pow(1 - t, 2) * t * cmd.x1 + 
                    3 * (1 - t) * t * t * cmd.x2 + 
                    Math.pow(t, 3) * cmd.x
          const y = Math.pow(1 - t, 3) * currentY + 
                    3 * Math.pow(1 - t, 2) * t * cmd.y1 + 
                    3 * (1 - t) * t * t * cmd.y2 + 
                    Math.pow(t, 3) * cmd.y
          points.push({ x, y })
        }
        currentX = cmd.x
        currentY = cmd.y
        break
        
      case 'Z':
        if (startX !== currentX || startY !== currentY) {
          points.push({ x: startX, y: startY })
        }
        currentX = startX
        currentY = startY
        break
    }
  }
  
  return points
}

// Split path into separate contours (outer shapes and holes)
function splitPathIntoContours(path) {
  const contours = []
  let currentContour = []
  
  for (const cmd of path.commands) {
    if (cmd.type === 'M') {
      if (currentContour.length > 0) {
        contours.push([...currentContour])
      }
      currentContour = [cmd]
    } else {
      currentContour.push(cmd)
    }
  }
  
  if (currentContour.length > 0) {
    contours.push(currentContour)
  }
  
  return contours
}

// Check if polygon is clockwise
function isClockwise(points) {
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    const p1 = points[i]
    const p2 = points[(i + 1) % points.length]
    sum += (p2.x - p1.x) * (p2.y + p1.y)
  }
  return sum > 0
}

// Expand polygon outward by a given amount (padding)
function expandPolygon(points, amount) {
  if (amount <= 0 || points.length < 3) return points
  
  const expanded = []
  const n = points.length
  
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n]
    const curr = points[i]
    const next = points[(i + 1) % n]
    
    // Calculate edge vectors
    const dx1 = curr.x - prev.x
    const dy1 = curr.y - prev.y
    const dx2 = next.x - curr.x
    const dy2 = next.y - curr.y
    
    // Calculate normals (perpendicular, pointing outward)
    const len1 = Math.sqrt(dx1 * dx1 + dy1 * dy1)
    const len2 = Math.sqrt(dx2 * dx2 + dy2 * dy2)
    
    if (len1 < 0.001 || len2 < 0.001) {
      expanded.push({ x: curr.x, y: curr.y })
      continue
    }
    
    // Outward normals (for clockwise winding, flip for counter-clockwise)
    const nx1 = -dy1 / len1
    const ny1 = dx1 / len1
    const nx2 = -dy2 / len2
    const ny2 = dx2 / len2
    
    // Average normal at vertex
    let nx = (nx1 + nx2) / 2
    let ny = (ny1 + ny2) / 2
    const nlen = Math.sqrt(nx * nx + ny * ny)
    
    if (nlen < 0.001) {
      nx = nx1
      ny = ny1
    } else {
      // Scale to maintain consistent offset distance
      const dot = nx1 * nx2 + ny1 * ny2
      const scale = 1 / Math.max(nlen, 0.5)
      nx *= scale
      ny *= scale
    }
    
    expanded.push({
      x: curr.x + nx * amount,
      y: curr.y + ny * amount
    })
  }
  
  return expanded
}

// Simplify polygon by removing collinear points
function simplifyPolygon(points, tolerance = 0.5) {
  if (points.length < 3) return points
  
  const simplified = [points[0]]
  
  for (let i = 1; i < points.length - 1; i++) {
    const prev = simplified[simplified.length - 1]
    const curr = points[i]
    const next = points[i + 1]
    
    // Calculate distance from point to line
    const dx = next.x - prev.x
    const dy = next.y - prev.y
    const len = Math.sqrt(dx * dx + dy * dy)
    
    if (len > 0) {
      const dist = Math.abs((curr.y - prev.y) * dx - (curr.x - prev.x) * dy) / len
      if (dist > tolerance) {
        simplified.push(curr)
      }
    } else {
      simplified.push(curr)
    }
  }
  
  simplified.push(points[points.length - 1])
  
  // Remove duplicate consecutive points
  const unique = [simplified[0]]
  for (let i = 1; i < simplified.length; i++) {
    const p = simplified[i]
    const last = unique[unique.length - 1]
    if (Math.abs(p.x - last.x) > 0.1 || Math.abs(p.y - last.y) > 0.1) {
      unique.push(p)
    }
  }
  
  return unique
}

// Create physics body from character
function createCharacterBody(char, font, fontSize, x, y, detail, padding = 0) {
  const path = font.getPath(char, 0, 0, fontSize)
  const bounds = path.getBoundingBox()
  const contourCommands = splitPathIntoContours(path)
  
  if (contourCommands.length === 0) return null
  
  // Convert each contour to polygon points
  const polygons = []
  
  for (const commands of contourCommands) {
    const fakePath = { commands }
    const points = pathToPolygon(fakePath, detail)
    
    if (points.length >= 3) {
      const simplified = simplifyPolygon(points, 0.3)
      if (simplified.length >= 3) {
        polygons.push(simplified)
      }
    }
  }
  
  if (polygons.length === 0) return null
  
  // Find the outer polygon (largest area, clockwise in screen coords)
  let outerIndex = 0
  let maxArea = 0
  
  for (let i = 0; i < polygons.length; i++) {
    let area = 0
    const pts = polygons[i]
    for (let j = 0; j < pts.length; j++) {
      const p1 = pts[j]
      const p2 = pts[(j + 1) % pts.length]
      area += p1.x * p2.y - p2.x * p1.y
    }
    area = Math.abs(area) / 2
    if (area > maxArea) {
      maxArea = area
      outerIndex = i
    }
  }
  
  let outerPolygon = polygons[outerIndex]
  
  // Apply padding to expand the collision shape
  if (padding > 0) {
    outerPolygon = expandPolygon(outerPolygon, padding)
  }
  
  // Calculate centroid of the bounding box for consistent positioning
  const bboxCx = (bounds.x1 + bounds.x2) / 2
  const bboxCy = (bounds.y1 + bounds.y2) / 2
  
  // Center the polygon around bbox center
  const centeredPoints = outerPolygon.map(p => ({
    x: p.x - bboxCx,
    y: p.y - bboxCy
  }))
  
  // Convert to Matter.js format
  const vertices = centeredPoints.map(p => ({ x: p.x, y: p.y }))
  
  // Ensure we have enough vertices
  if (vertices.length < 3) return null
  
  // Store glyph rendering data
  const glyphData = {
    character: char,
    fontSize: fontSize,
    // Offset from body center to where we draw the glyph
    offsetX: -bboxCx,
    offsetY: -bboxCy
  }
  
  // Physics properties for better collision
  const physicsProps = {
    render: { fillStyle: '#000' },
    friction: 0.8,
    frictionStatic: 1.0,
    frictionAir: 0.01,
    restitution: 0.05,
    density: 0.002,
    slop: 0.01,
    ...glyphData
  }
  
  try {
    // Try to create body from vertices with decomposition
    const body = Bodies.fromVertices(
      x + bboxCx,
      y + bboxCy,
      [vertices],
      physicsProps,
      true // flagInternal
    )
    
    if (body) {
      return body
    }
  } catch (e) {
    console.warn(`Could not create complex body for '${char}', using fallback`)
  }
  
  // Fallback: create simple convex hull
  try {
    const hull = Matter.Vertices.hull(vertices)
    if (hull.length >= 3) {
      return Bodies.fromVertices(
        x + bboxCx,
        y + bboxCy,
        [hull],
        physicsProps,
        true
      )
    }
  } catch (e) {
    console.warn(`Convex hull failed for '${char}'`)
  }
  
  // Ultimate fallback: bounding box
  const bboxWidth = bounds.x2 - bounds.x1 + padding * 2
  const bboxHeight = bounds.y2 - bounds.y1 + padding * 2
  
  return Bodies.rectangle(
    x + bboxCx,
    y + bboxCy,
    bboxWidth,
    bboxHeight,
    physicsProps
  )
}

// Detect and remove stuck/overlapping bodies
function removeStuckBodies(bodies, world, padding) {
  const detector = Matter.Detector.create()
  // Include sleeping bodies in collision check since they might overlap
  const activeBodies = bodies.filter(b => (!b.isStatic || b.isSleeping) && !b.removed)
  
  Matter.Detector.setBodies(detector, activeBodies)
  const collisions = Matter.Detector.collisions(detector)
  
  // Find bodies that are deeply overlapping (not just touching)
  const stuckPairs = []
  const overlapThreshold = padding + 2 // Bodies overlapping more than this are "stuck"
  
  for (const collision of collisions) {
    const { bodyA, bodyB, depth } = collision
    
    // Check if they're significantly overlapping
    if (depth > overlapThreshold) {
      stuckPairs.push({ bodyA, bodyB, depth })
    }
  }
  
  // Also check for bodies that are too close (centers very near)
  for (let i = 0; i < activeBodies.length; i++) {
    for (let j = i + 1; j < activeBodies.length; j++) {
      const a = activeBodies[i]
      const b = activeBodies[j]
      
      if (a.removed || b.removed) continue
      
      const dx = a.position.x - b.position.x
      const dy = a.position.y - b.position.y
      const dist = Math.sqrt(dx * dx + dy * dy)
      
      // If centers are very close, they're probably stuck
      const minDist = Math.min(a.fontSize || 20, b.fontSize || 20) * 0.3
      if (dist < minDist) {
        // Check if this pair isn't already in stuckPairs
        const exists = stuckPairs.some(p => 
          (p.bodyA === a && p.bodyB === b) || (p.bodyA === b && p.bodyB === a)
        )
        if (!exists) {
          stuckPairs.push({ bodyA: a, bodyB: b, depth: minDist - dist })
        }
      }
    }
  }
  
  // Remove one body from each stuck pair (the one that's higher up)
  let removedCount = 0
  const toRemove = new Set()
  
  for (const { bodyA, bodyB } of stuckPairs) {
    if (toRemove.has(bodyA) || toRemove.has(bodyB)) continue
    if (bodyA.removed || bodyB.removed) continue
    
    // Remove the one that's higher (smaller y = higher on screen)
    const removeBody = bodyA.position.y < bodyB.position.y ? bodyA : bodyB
    toRemove.add(removeBody)
  }
  
  // Actually remove the bodies
  for (const body of toRemove) {
    body.removed = true
    Composite.remove(world, body)
    removedCount++
  }
  
  return removedCount
}

// Stop simulation
function stopSimulation() {
  simulationStopped = true
  stopBtn.style.display = 'none'
  runBtn.disabled = false
  setStatus('ready', 'Simulation stopped')
}

// Run physics simulation
async function runSimulation() {
  if (!currentFont) {
    alert('Please wait for font to load')
    return
  }
  
  simulationComplete = false
  simulationStopped = false
  exportBtn.disabled = true
  copySvgBtn.disabled = true
  runBtn.disabled = true
  stopBtn.style.display = 'block'
  setStatus('running', 'Generating bodies...')
  setProgress(0)
  
  const characters = charactersInput.value || 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  const fontSize = parseInt(textScaleInput.value)
  const sizeVariation = parseFloat(sizeVariationInput.value) / 100 // Convert percentage to decimal
  const charCount = parseInt(charCountInput.value)
  const detail = parseInt(contourDetailInput.value)
  const padding = parseInt(collisionPaddingInput.value)
  const textColor = textColorInput.value
  const bgColor = bgColorInput.value
  const width = parseInt(exportWidthInput.value)
  const height = parseInt(exportHeightInput.value)
  
  // Set canvas size to match preview (scaled down for display)
  const maxPreviewWidth = 800
  const maxPreviewHeight = 600
  const scaleX = maxPreviewWidth / width
  const scaleY = maxPreviewHeight / height
  const previewScale = Math.min(scaleX, scaleY, 1)
  
  // Store params for jiggle
  simParams = { previewScale, width, height, textColor, bgColor }
  
  canvas.width = width * previewScale
  canvas.height = height * previewScale
  
  // Create physics engine with improved collision settings
  engine = Engine.create({
    gravity: { x: 0, y: 1 },
    positionIterations: 10,
    velocityIterations: 8
  })
  
  const world = engine.world
  
  // Scale factor for physics (work at actual resolution)
  const physicsScale = 1
  
  // Create ground and walls
  const wallThickness = 100
  const ground = Bodies.rectangle(
    width / 2, height + wallThickness / 2,
    width + wallThickness * 2, wallThickness,
    { isStatic: true }
  )
  const leftWall = Bodies.rectangle(
    -wallThickness / 2, height / 2,
    wallThickness, height * 2,
    { isStatic: true }
  )
  const rightWall = Bodies.rectangle(
    width + wallThickness / 2, height / 2,
    wallThickness, height * 2,
    { isStatic: true }
  )
  
  Composite.add(world, [ground, leftWall, rightWall])
  
  // Store references for jiggle functionality
  simWorld = world
  
  // Bodies array
  const bodies = []
  allSimBodies = bodies // Store reference
  setProgress(10)
  
  await new Promise(resolve => setTimeout(resolve, 10))
  
  // Pre-generate all character data with size variation
  const charData = []
  const maxSize = fontSize * (1 + sizeVariation) // Calculate max size once for positioning
  for (let i = 0; i < charCount; i++) {
    const char = characters[Math.floor(Math.random() * characters.length)]
    // Apply size variation: fontSize * (1 + random(-variation, +variation))
    const variationFactor = 1 + (Math.random() * 2 - 1) * sizeVariation
    const charSize = fontSize * variationFactor
    // Ensure x position accounts for max size to avoid spawning outside canvas
    const x = Math.random() * (width - maxSize) + maxSize / 2
    charData.push({ char, x, size: charSize })
  }
  
  setStatus('running', 'Running simulation with gradual drop...')
  setProgress(15)
  
  // Simulation with gradual dropping
  let stableFrames = 0
  const requiredStableFrames = 60
  let lastPositions = new Map()
  let bodyStableCounts = new Map() // Track per-body stability for sleep optimization
  let frame = 0
  const maxFrames = 6000 // More frames since we're dropping gradually
  
  // Drop settings
  let nextDropIndex = 0
  const dropInterval = 8 // Frames between each drop
  // Account for maximum possible size with variation (reuse maxSize calculated above)
  const dropHeight = -maxSize - 20 // Start just above the canvas
  
  // Sleep optimization settings - aggressive for better performance
  const sleepThreshold = 1.0 // Movement threshold (per check interval)
  const sleepSpeedThreshold = 2.0 // Velocity threshold
  const sleepAngularThreshold = 0.1 // Angular velocity threshold
  const baseSleepFrames = 10 // Base frames of stability before sleeping
  let sleepCount = 0 // Track how many bodies have been put to sleep
  
  // Check individual body stability and put stable bodies to sleep
  const updateBodySleep = () => {
    for (const body of bodies) {
      if (body.isStatic || body.removed) continue
      
      const lastPos = lastPositions.get(body.id)
      if (!lastPos) {
        lastPositions.set(body.id, { x: body.position.x, y: body.position.y })
        bodyStableCounts.set(body.id, 0)
        continue
      }
      
      const dx = Math.abs(body.position.x - lastPos.x)
      const dy = Math.abs(body.position.y - lastPos.y)
      const movement = Math.sqrt(dx * dx + dy * dy)
      
      // Check velocity
      const speed = Math.sqrt(body.velocity.x * body.velocity.x + body.velocity.y * body.velocity.y)
      const angularSpeed = Math.abs(body.angularVelocity)
      
      lastPositions.set(body.id, { x: body.position.x, y: body.position.y })
      
      // Bodies near the bottom (higher Y) sleep faster
      const bottomFactor = Math.min(1, body.position.y / (height * 0.7))
      const adjustedSleepFrames = Math.max(3, baseSleepFrames * (1 - bottomFactor * 0.7))
      
      // Body is stable if it's barely moving and has low velocity
      const isStable = movement < sleepThreshold && 
                       speed < sleepSpeedThreshold && 
                       angularSpeed < sleepAngularThreshold
      
      if (isStable) {
        const stableCount = (bodyStableCounts.get(body.id) || 0) + 1
        bodyStableCounts.set(body.id, stableCount)
        
        // Put body to sleep if it's been stable long enough
        if (stableCount >= adjustedSleepFrames) {
          Body.setStatic(body, true)
          body.isSleeping = true // Mark as sleeping (not a wall)
          sleepCount++
        }
      } else {
        bodyStableCounts.set(body.id, 0)
      }
    }
  }
  
  const checkStability = () => {
    if (bodies.length === 0) return false
    
    let maxMovement = 0
    let activeCount = 0
    
    for (const body of bodies) {
      if (body.isStatic || body.removed) continue
      activeCount++
      
      const lastPos = lastPositions.get(body.id) || { x: Infinity, y: Infinity }
      const dx = Math.abs(body.position.x - lastPos.x)
      const dy = Math.abs(body.position.y - lastPos.y)
      const movement = Math.sqrt(dx * dx + dy * dy)
      
      maxMovement = Math.max(maxMovement, movement)
    }
    
    // Consider stable if no active bodies or all are barely moving
    return activeCount === 0 || maxMovement < 0.1
  }
  
  // Simulation loop with gradual dropping
  while ((stableFrames < requiredStableFrames || nextDropIndex < charCount) && frame < maxFrames && !simulationStopped) {
    // Check if stopped
    if (simulationStopped) break
    
    // Drop a new character at intervals
    if (nextDropIndex < charCount && frame % dropInterval === 0) {
      const { char, x, size } = charData[nextDropIndex]
      const body = createCharacterBody(char, currentFont, size, x, dropHeight, detail, padding)
      
      if (body) {
        // Add slight random rotation
        Body.rotate(body, (Math.random() - 0.5) * 0.5)
        bodies.push(body)
        Composite.add(world, body)
      }
      
      nextDropIndex++
    }
    
    Engine.update(engine, 1000 / 60)
    frame++
    
    // Update body sleep states frequently for optimization
    if (frame % 3 === 0) {
      updateBodySleep()
    }
    
    // Only check stability after all characters have been dropped
    if (nextDropIndex >= charCount && frame % 5 === 0) {
      if (checkStability()) {
        stableFrames++
      } else {
        stableFrames = 0
      }
    }
    
    // Update progress and render preview periodically
    if (frame % 20 === 0) {
      const dropProgress = nextDropIndex / charCount
      const stabilityProgress = nextDropIndex >= charCount ? stableFrames / requiredStableFrames : 0
      const overallProgress = dropProgress * 0.7 + stabilityProgress * 0.3
      
      setProgress(15 + overallProgress * 70)
      
      // Count active (non-sleeping) bodies
      const activeBodies = bodies.filter(b => !b.isStatic && !b.removed).length
      
      if (nextDropIndex < charCount) {
        setStatus('running', `Dropping ${nextDropIndex}/${charCount}... (${sleepCount} sleeping)`)
      } else {
        setStatus('running', `Settling... (${activeBodies} active, ${sleepCount} sleeping)`)
      }
      
      // Render preview
      renderFrame(bodies, textColor, bgColor, previewScale, width, height)
      
      await new Promise(resolve => setTimeout(resolve, 1))
    }
  }
  
  // If stopped, finalize current state
  if (simulationStopped) {
    const remainingBodies = bodies.filter(b => !b.removed)
    
    // Store final body states with glyph data
    finalBodies = remainingBodies.map(body => ({
      position: { x: body.position.x, y: body.position.y },
      angle: body.angle,
      character: body.character,
      fontSize: body.fontSize
    }))
    
    // Final render
    renderFrame(remainingBodies, textColor, bgColor, previewScale, width, height)
    
    setProgress(100)
    setStatus('ready', `Simulation stopped (${frame} frames, ${remainingBodies.length} glyphs)`)
    hideProgress()
    
    simulationComplete = true
    exportBtn.disabled = false
    copySvgBtn.disabled = false
    jiggleBtn.disabled = false
    runBtn.disabled = false
    return
  }
  
  setProgress(90)
  setStatus('running', 'Removing stuck glyphs...')
  
  // Remove overlapping/stuck glyphs
  const removedCount = removeStuckBodies(bodies, world, padding)
  
  // Run a few more frames to let things settle after removal
  if (removedCount > 0) {
    for (let i = 0; i < 120; i++) {
      if (simulationStopped) break
      Engine.update(engine, 1000 / 60)
    }
  }
  
  // Filter out removed bodies (keep sleeping bodies which are now static but should be rendered)
  const remainingBodies = bodies.filter(b => !b.removed)
  
  setProgress(95)
  setStatus('running', 'Finalizing...')
  
  // Store final body states with glyph data (include sleeping bodies which are now static)
  finalBodies = remainingBodies.map(body => ({
    position: { x: body.position.x, y: body.position.y },
    angle: body.angle,
    character: body.character,
    fontSize: body.fontSize
  }))
  
  // Final render
  renderFrame(remainingBodies, textColor, bgColor, previewScale, width, height)
  
  setProgress(100)
  setStatus('complete', `Complete (${frame} frames, ${sleepCount} optimized, ${removedCount} stuck removed)`)
  hideProgress()
  
  simulationComplete = true
  exportBtn.disabled = false
  copySvgBtn.disabled = false
  jiggleBtn.disabled = false
  runBtn.disabled = false
  stopBtn.style.display = 'none'
}

// Jiggle function - wakes all sleeping bodies and runs more simulation
async function jiggleSimulation() {
  if (!engine || !simulationComplete || allSimBodies.length === 0) {
    return
  }
  
  jiggleBtn.disabled = true
  runBtn.disabled = true
  setStatus('running', 'Jiggling...')
  
  const { previewScale, width, height, textColor, bgColor } = simParams
  
  // Wake up all sleeping bodies
  let wokenCount = 0
  for (const body of allSimBodies) {
    if (body.isSleeping && !body.removed) {
      Body.setStatic(body, false)
      body.isSleeping = false
      wokenCount++
      
      // Give a tiny random impulse to help them settle
      Body.applyForce(body, body.position, {
        x: (Math.random() - 0.5) * 0.0001,
        y: 0.0001
      })
    }
  }
  
  setStatus('running', `Woke ${wokenCount} bodies, settling...`)
  
  // Track stability for re-sleeping
  const lastPositions = new Map()
  const bodyStableCounts = new Map()
  const sleepThreshold = 1.0
  const sleepSpeedThreshold = 2.0
  const sleepAngularThreshold = 0.1
  const baseSleepFrames = 10
  let sleepCount = 0
  
  // Run simulation for a bit
  const jiggleFrames = 300
  let stableFrames = 0
  const requiredStableFrames = 40
  
  for (let frame = 0; frame < jiggleFrames; frame++) {
    Engine.update(engine, 1000 / 60)
    
    // Check for sleeping every few frames
    if (frame % 3 === 0) {
      for (const body of allSimBodies) {
        if (body.isStatic || body.removed) continue
        
        const lastPos = lastPositions.get(body.id)
        if (!lastPos) {
          lastPositions.set(body.id, { x: body.position.x, y: body.position.y })
          bodyStableCounts.set(body.id, 0)
          continue
        }
        
        const dx = Math.abs(body.position.x - lastPos.x)
        const dy = Math.abs(body.position.y - lastPos.y)
        const movement = Math.sqrt(dx * dx + dy * dy)
        const speed = Math.sqrt(body.velocity.x * body.velocity.x + body.velocity.y * body.velocity.y)
        const angularSpeed = Math.abs(body.angularVelocity)
        
        lastPositions.set(body.id, { x: body.position.x, y: body.position.y })
        
        const bottomFactor = Math.min(1, body.position.y / (height * 0.7))
        const adjustedSleepFrames = Math.max(3, baseSleepFrames * (1 - bottomFactor * 0.7))
        
        if (movement < sleepThreshold && speed < sleepSpeedThreshold && angularSpeed < sleepAngularThreshold) {
          const stableCount = (bodyStableCounts.get(body.id) || 0) + 1
          bodyStableCounts.set(body.id, stableCount)
          
          if (stableCount >= adjustedSleepFrames) {
            Body.setStatic(body, true)
            body.isSleeping = true
            sleepCount++
          }
        } else {
          bodyStableCounts.set(body.id, 0)
        }
      }
    }
    
    // Check global stability
    if (frame % 5 === 0) {
      const activeBodies = allSimBodies.filter(b => !b.isStatic && !b.removed)
      let maxMovement = 0
      
      for (const body of activeBodies) {
        const lastPos = lastPositions.get(body.id) || { x: body.position.x, y: body.position.y }
        const dx = Math.abs(body.position.x - lastPos.x)
        const dy = Math.abs(body.position.y - lastPos.y)
        maxMovement = Math.max(maxMovement, Math.sqrt(dx * dx + dy * dy))
      }
      
      if (activeBodies.length === 0 || maxMovement < 0.1) {
        stableFrames++
        if (stableFrames >= requiredStableFrames) {
          break // Early exit if stable
        }
      } else {
        stableFrames = 0
      }
    }
    
    // Render preview
    if (frame % 10 === 0) {
      const activeBodies = allSimBodies.filter(b => !b.isStatic && !b.removed).length
      setStatus('running', `Settling... (${activeBodies} active, ${sleepCount} sleeping)`)
      renderFrame(allSimBodies, textColor, bgColor, previewScale, width, height)
      await new Promise(resolve => setTimeout(resolve, 1))
    }
  }
  
  // Update final bodies
  const remainingBodies = allSimBodies.filter(b => !b.removed)
  finalBodies = remainingBodies.map(body => ({
    position: { x: body.position.x, y: body.position.y },
    angle: body.angle,
    character: body.character,
    fontSize: body.fontSize
  }))
  
  // Final render
  renderFrame(remainingBodies, textColor, bgColor, previewScale, width, height)
  
  setStatus('complete', `Jiggle complete (${sleepCount} now sleeping)`)
  jiggleBtn.disabled = false
  runBtn.disabled = false
}

// Draw a glyph path on a canvas context
function drawGlyph(context, font, char, fontSize, x, y, angle) {
  context.save()
  context.translate(x, y)
  context.rotate(angle)
  
  // Get the path at origin
  const path = font.getPath(char, 0, 0, fontSize)
  const bounds = path.getBoundingBox()
  const offsetX = -(bounds.x1 + bounds.x2) / 2
  const offsetY = -(bounds.y1 + bounds.y2) / 2
  
  // Draw path commands
  context.beginPath()
  for (const cmd of path.commands) {
    switch (cmd.type) {
      case 'M':
        context.moveTo(cmd.x + offsetX, cmd.y + offsetY)
        break
      case 'L':
        context.lineTo(cmd.x + offsetX, cmd.y + offsetY)
        break
      case 'Q':
        context.quadraticCurveTo(
          cmd.x1 + offsetX, cmd.y1 + offsetY,
          cmd.x + offsetX, cmd.y + offsetY
        )
        break
      case 'C':
        context.bezierCurveTo(
          cmd.x1 + offsetX, cmd.y1 + offsetY,
          cmd.x2 + offsetX, cmd.y2 + offsetY,
          cmd.x + offsetX, cmd.y + offsetY
        )
        break
      case 'Z':
        context.closePath()
        break
    }
  }
  context.fill()
  context.restore()
}

// Render a frame
function renderFrame(bodies, textColor, bgColor, scale, fullWidth, fullHeight) {
  ctx.save()
  ctx.scale(scale, scale)
  
  // Clear with background
  ctx.fillStyle = bgColor
  ctx.fillRect(0, 0, fullWidth, fullHeight)
  
  // Draw each body using actual font glyphs
  ctx.fillStyle = textColor
  
  for (const body of bodies) {
    // Skip walls (static bodies without character data), but include sleeping glyphs
    if (body.isStatic && !body.isSleeping) continue
    if (!body.character || !body.fontSize) continue
    
    drawGlyph(
      ctx,
      currentFont,
      body.character,
      body.fontSize,
      body.position.x,
      body.position.y,
      body.angle
    )
  }
  
  ctx.restore()
}

// Export to PNG
function exportPNG() {
  if (finalBodies.length === 0) {
    alert('Please run simulation first')
    return
  }
  
  if (!currentFont) {
    alert('Font not loaded')
    return
  }
  
  const textColor = textColorInput.value
  const bgColor = bgColorInput.value
  const width = parseInt(exportWidthInput.value)
  const height = parseInt(exportHeightInput.value)
  
  // Create export canvas at full resolution
  const exportCanvas = document.createElement('canvas')
  exportCanvas.width = width
  exportCanvas.height = height
  const exportCtx = exportCanvas.getContext('2d')
  
  // Clear with background
  exportCtx.fillStyle = bgColor
  exportCtx.fillRect(0, 0, width, height)
  
  // Draw each body using actual font glyphs
  exportCtx.fillStyle = textColor
  
  for (const bodyData of finalBodies) {
    if (!bodyData.character || !bodyData.fontSize) continue
    
    drawGlyph(
      exportCtx,
      currentFont,
      bodyData.character,
      bodyData.fontSize,
      bodyData.position.x,
      bodyData.position.y,
      bodyData.angle
    )
  }
  
  // Download
  const link = document.createElement('a')
  link.download = `text-physics-${Date.now()}.png`
  link.href = exportCanvas.toDataURL('image/png')
  link.click()
}

// Convert opentype.js path to SVG path data string
function pathToSvgD(path, offsetX = 0, offsetY = 0) {
  let d = ''
  for (const cmd of path.commands) {
    switch (cmd.type) {
      case 'M':
        d += `M${cmd.x + offsetX} ${cmd.y + offsetY}`
        break
      case 'L':
        d += `L${cmd.x + offsetX} ${cmd.y + offsetY}`
        break
      case 'Q':
        d += `Q${cmd.x1 + offsetX} ${cmd.y1 + offsetY} ${cmd.x + offsetX} ${cmd.y + offsetY}`
        break
      case 'C':
        d += `C${cmd.x1 + offsetX} ${cmd.y1 + offsetY} ${cmd.x2 + offsetX} ${cmd.y2 + offsetY} ${cmd.x + offsetX} ${cmd.y + offsetY}`
        break
      case 'Z':
        d += 'Z'
        break
    }
  }
  return d
}

// Generate SVG content
function generateSvg() {
  if (finalBodies.length === 0) {
    return null
  }
  
  if (!currentFont) {
    return null
  }
  
  const textColor = textColorInput.value
  const bgColor = bgColorInput.value
  const width = parseInt(exportWidthInput.value)
  const height = parseInt(exportHeightInput.value)
  
  let paths = ''
  
  for (const bodyData of finalBodies) {
    if (!bodyData.character || !bodyData.fontSize) continue
    
    const path = currentFont.getPath(bodyData.character, 0, 0, bodyData.fontSize)
    const bounds = path.getBoundingBox()
    const offsetX = -(bounds.x1 + bounds.x2) / 2
    const offsetY = -(bounds.y1 + bounds.y2) / 2
    
    const d = pathToSvgD(path, offsetX, offsetY)
    
    // Apply rotation and translation via transform
    const x = bodyData.position.x
    const y = bodyData.position.y
    const angleDeg = bodyData.angle * (180 / Math.PI)
    
    paths += `  <path d="${d}" transform="translate(${x}, ${y}) rotate(${angleDeg})"/>\n`
  }
  
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect width="${width}" height="${height}" fill="${bgColor}"/>
  <g fill="${textColor}">
${paths}  </g>
</svg>`
  
  return svg
}

// Copy SVG to clipboard
async function copySvg() {
  const svg = generateSvg()
  
  if (!svg) {
    alert('Please run simulation first')
    return
  }
  
  try {
    await navigator.clipboard.writeText(svg)
    setStatus('complete', 'SVG copied to clipboard')
  } catch (err) {
    console.error('Failed to copy SVG:', err)
    alert('Failed to copy SVG to clipboard')
  }
}

// Event listeners
runBtn.addEventListener('click', runSimulation)
stopBtn.addEventListener('click', stopSimulation)
jiggleBtn.addEventListener('click', jiggleSimulation)
exportBtn.addEventListener('click', exportPNG)
copySvgBtn.addEventListener('click', copySvg)

// Initialize
initRangeInputs()

// Initialize display values
textScaleValue.textContent = `${textScaleInput.value}px`
sizeVariationValue.textContent = `${sizeVariationInput.value}%`
charCountValue.textContent = charCountInput.value
contourDetailValue.textContent = contourDetailInput.value
collisionPaddingValue.textContent = `${collisionPaddingInput.value}px`
textColorValue.textContent = textColorInput.value
bgColorValue.textContent = bgColorInput.value

// Load default font
loadFont()

// Draw initial empty canvas
ctx.fillStyle = bgColorInput.value
ctx.fillRect(0, 0, canvas.width, canvas.height)

