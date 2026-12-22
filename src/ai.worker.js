import { chooseMove } from './ai.js'

onmessage = ({ data: { id, me, opp, level } }) => {
  postMessage({ id, cell: chooseMove(me, opp, level) })
}
