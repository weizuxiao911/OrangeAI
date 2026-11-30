import { render } from "solid-js/web"
import "../styles/base.css"
import "../styles/shell.css"
import "../styles/modal.css"
import { Chatbot } from "../components/Chatbot"

render(() => <Chatbot />, document.getElementById("root")!)
